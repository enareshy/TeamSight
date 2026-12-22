/**
 * Public API for other apps (BusinessView's CRM connection and anything else). Authenticate with
 * `Authorization: Bearer <private token>`; the Location ID header is optional and checked when sent.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { one, query } from '../db.js';
import { h, idParam, found } from '../http.js';
import { HttpError, sha256 } from '../util.js';
import { fullName, upsertContact } from '../contacts-lib.js';
import { emit } from '../automation.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { apiLocation?: { id: number; public_id: string; name: string } } }
}

async function apiAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const t = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!t) throw new HttpError(401, 'Send your private token as "Authorization: Bearer <token>".');
    const l = await one('SELECT id, public_id, name FROM locations WHERE api_token_hash=$1', [sha256(t)]);
    if (!l) throw new HttpError(401, 'That token is not valid. Make a new one under Settings > BusinessView & API.');
    const asked = req.get('x-location-id') ?? req.query.locationId;
    if (asked && asked !== l.public_id) throw new HttpError(403, 'This token belongs to another location.');
    req.apiLocation = l;
    next();
  } catch (e) { next(e); }
}

const L = (req: Request) => req.apiLocation!.id;
const limit = (req: Request) => Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
const offset = (req: Request) => Math.max(0, Number(req.query.offset ?? 0));

export function apiV1Router() {
  const r = Router();
  r.use(apiAuth);

  r.get('/location', h(async (req, res) => {
    res.json(await one('SELECT public_id AS id, name, email, phone, website, address, city, state, country, timezone, currency FROM locations WHERE id=$1', [L(req)]));
  }));

  r.get('/contacts', h(async (req, res) => {
    const params: unknown[] = [L(req)];
    let where = 'location_id=$1 AND deleted_at IS NULL';
    if (req.query.query) { params.push(`%${req.query.query}%`); where += ` AND (first_name || ' ' || last_name || ' ' || coalesce(email,'') || ' ' || coalesce(phone,'')) ILIKE $${params.length}`; }
    if (req.query.updatedAfter) { params.push(String(req.query.updatedAfter)); where += ` AND updated_at > $${params.length}::timestamptz`; }
    const total = (await one(`SELECT count(*)::int AS n FROM contacts WHERE ${where}`, params)).n;
    params.push(limit(req), offset(req));
    const rows = (await query(`SELECT id, first_name, last_name, email, phone, company_name, source, type, tags, city, state, country, date_of_birth, custom, created_at, updated_at
      FROM contacts WHERE ${where} ORDER BY id LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    res.json({ contacts: rows.map((c) => ({ ...c, name: fullName(c) })), total });
  }));
  r.get('/contacts/:id', h(async (req, res) => {
    res.json(found(await one('SELECT * FROM contacts WHERE id=$1 AND location_id=$2 AND deleted_at IS NULL', [idParam(req), L(req)]), 'Contact'));
  }));
  r.post('/contacts', h(async (req, res) => {
    const b = z.object({ name: z.string().optional(), first_name: z.string().optional(), last_name: z.string().optional(), email: z.string().email().nullish(), phone: z.string().nullish(),
      source: z.string().default('api'), tags: z.array(z.string()).default([]), company_name: z.string().nullish() }).parse(req.body);
    if (!b.email && !b.phone) throw new HttpError(400, 'Send an email or a phone number.');
    const { contact, created } = await upsertContact(L(req), b);
    if (created) await emit(L(req), 'contact_created', contact.id, { source: b.source });
    res.status(created ? 201 : 200).json({ contact, created });
  }));

  r.get('/pipelines', h(async (req, res) => {
    const pipes = (await query('SELECT id, name FROM pipelines WHERE location_id=$1 ORDER BY id', [L(req)])).rows;
    const stages = (await query('SELECT s.id, s.name, s.position, s.pipeline_id FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.location_id=$1 ORDER BY s.position', [L(req)])).rows;
    res.json({ pipelines: pipes.map((p) => ({ ...p, stages: stages.filter((s) => s.pipeline_id === p.id) })) });
  }));
  r.get('/opportunities', h(async (req, res) => {
    const rows = (await query(`SELECT o.id, o.name, o.value, o.status, o.source, o.pipeline_id, o.stage_id, s.name AS stage, o.contact_id, o.created_at, o.updated_at
      FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id WHERE o.location_id=$1 ORDER BY o.id LIMIT $2 OFFSET $3`, [L(req), limit(req), offset(req)])).rows;
    res.json({ opportunities: rows });
  }));
  r.get('/appointments', h(async (req, res) => {
    const rows = (await query(`SELECT a.id, a.title, a.start_at, a.end_at, a.status, a.contact_id, k.name AS calendar FROM appointments a LEFT JOIN calendars k ON k.id=a.calendar_id
      WHERE a.location_id=$1 AND a.start_at > now() - interval '30 days' ORDER BY a.start_at LIMIT $2 OFFSET $3`, [L(req), limit(req), offset(req)])).rows;
    res.json({ appointments: rows });
  }));
  r.get('/invoices', h(async (req, res) => {
    const rows = (await query(`SELECT id, kind, number, contact_id, status, issue_date, due_date, total, amount_paid FROM invoices WHERE location_id=$1 AND status <> 'draft' ORDER BY id DESC LIMIT $2 OFFSET $3`, [L(req), limit(req), offset(req)])).rows;
    res.json({ invoices: rows });
  }));
  r.get('/conversations/:contactId/messages', h(async (req, res) => {
    const rows = (await query(`SELECT id, direction, channel, subject, body, status, created_at FROM messages WHERE location_id=$1 AND contact_id=$2 ORDER BY id DESC LIMIT $3`, [L(req), idParam(req, 'contactId'), limit(req)])).rows;
    res.json({ messages: rows });
  }));

  return r;
}
