/** Calendars, appointments, pipelines and opportunities. */
import { Router } from 'express';
import { z } from 'zod';
import { one, query, withTransaction } from '../db.js';
import { audit, gate } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError, uniqueSlug, publicOrigin } from '../util.js';
import { book, freeSlots, DEFAULT_AVAILABILITY } from '../calendar-lib.js';
import { emit } from '../automation.js';
import { logActivity } from '../contacts-lib.js';
import { optStr, str } from '../crud.js';

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const calendarBody = z.object({
  name: str(120).min(1), kind: z.enum(['personal', 'round_robin', 'collective', 'class', 'service']).default('personal'), description: str(2000).default(''),
  duration_min: z.number().int().min(5).max(600).default(30), slot_interval_min: z.number().int().min(5).max(600).default(30), buffer_min: z.number().int().min(0).max(240).default(0),
  min_notice_hours: z.number().int().min(0).max(720).default(2), days_ahead: z.number().int().min(1).max(365).default(30), max_per_slot: z.number().int().min(1).max(500).default(1),
  availability: z.record(z.array(z.tuple([hhmm, hhmm]))).default(DEFAULT_AVAILABILITY as any), team_user_ids: z.array(z.number().int()).default([]),
  meeting_location: str(500).default(''), color: str(20).default('#6d5efc'), auto_confirm: z.boolean().default(true), active: z.boolean().default(true),
});

export function salesRouter() {
  const r = Router();
  r.use(['/calendars', '/appointments', '/blocked-slots'], gate('calendars'));
  r.use(['/pipelines', '/opportunities'], gate('opportunities'));

  // ---- Calendars -----------------------------------------------------------------
  r.get('/calendars', h(async (req, res) => {
    const rows = (await query(`SELECT k.*, (SELECT count(*)::int FROM appointments a WHERE a.calendar_id=k.id AND a.start_at > now() AND a.status <> 'cancelled') AS upcoming FROM calendars k WHERE location_id=$1 ORDER BY name`, [loc(req)])).rows;
    res.json({ items: rows, bookingBase: `${publicOrigin()}/p/book/` });
  }));
  r.post('/calendars', h(async (req, res) => {
    const b = calendarBody.parse(req.body);
    const row = (await query(`INSERT INTO calendars(location_id, name, slug, kind, description, duration_min, slot_interval_min, buffer_min, min_notice_hours, days_ahead, max_per_slot,
        availability, team_user_ids, meeting_location, color, auto_confirm, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
      [loc(req), b.name, uniqueSlug(b.name), b.kind, b.description, b.duration_min, b.slot_interval_min, b.buffer_min, b.min_notice_hours, b.days_ahead, b.kind === 'class' ? Math.max(b.max_per_slot, 10) : b.max_per_slot,
        JSON.stringify(b.availability), b.team_user_ids.length ? b.team_user_ids : [uid(req)], b.meeting_location, b.color, b.auto_confirm, b.active])).rows[0];
    await audit(req, 'created', 'calendar', row.id);
    res.status(201).json(row);
  }));
  r.patch('/calendars/:id', h(async (req, res) => {
    const b = calendarBody.partial().parse(req.body);
    const keys = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
    const v = (k: string) => (k === 'availability' ? JSON.stringify((b as any)[k]) : (b as any)[k]);
    const row = found((await query(`UPDATE calendars SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(',') || 'name=name'} WHERE id=$1 AND location_id=$2 RETURNING *`, [idParam(req), loc(req), ...keys.map(v)])).rows[0]);
    res.json(row);
  }));
  r.delete('/calendars/:id', h(async (req, res) => {
    await query('DELETE FROM calendars WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));
  r.get('/calendars/:id/slots', h(async (req, res) => {
    found(await one('SELECT id FROM calendars WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Calendar');
    const from = String(req.query.from ?? new Date().toISOString().slice(0, 10));
    const out = await freeSlots(idParam(req), from, Math.min(31, Number(req.query.days ?? 7)));
    res.json({ timezone: out.timezone, slots: out.slots });
  }));

  // ---- Appointments ----------------------------------------------------------------
  r.get('/appointments', h(async (req, res) => {
    const params: unknown[] = [loc(req)];
    const where = ['a.location_id=$1'];
    if (req.query.from) { params.push(req.query.from); where.push(`a.start_at >= $${params.length}::timestamptz`); }
    if (req.query.to) { params.push(req.query.to); where.push(`a.start_at < $${params.length}::timestamptz`); }
    if (req.query.calendar) { params.push(Number(req.query.calendar)); where.push(`a.calendar_id=$${params.length}`); }
    if (req.query.status) { params.push(String(req.query.status)); where.push(`a.status=$${params.length}`); }
    if (req.session!.onlyAssigned) { params.push(uid(req)); where.push(`a.assigned_to=$${params.length}`); }
    const rows = (await query(`SELECT a.*, k.name AS calendar_name, k.color, c.first_name, c.last_name, c.phone, c.email, u.name AS assigned_name
      FROM appointments a LEFT JOIN calendars k ON k.id=a.calendar_id LEFT JOIN contacts c ON c.id=a.contact_id LEFT JOIN users u ON u.id=a.assigned_to
      WHERE ${where.join(' AND ')} ORDER BY a.start_at LIMIT 1000`, params)).rows;
    res.json({ items: rows });
  }));
  r.post('/appointments', h(async (req, res) => {
    const b = z.object({ calendar_id: z.number().int(), contact_id: z.number().int(), start_at: z.string(), title: optStr(200), notes: str(4000).default(''), force: z.boolean().default(false), assigned_to: z.number().int().nullish() }).parse(req.body);
    found(await one('SELECT id FROM calendars WHERE id=$1 AND location_id=$2', [b.calendar_id, loc(req)]), 'Calendar');
    found(await one('SELECT id FROM contacts WHERE id=$1 AND location_id=$2', [b.contact_id, loc(req)]), 'Contact');
    const appt = await book(b.calendar_id, b.start_at, b.contact_id, { source: 'app', notes: b.notes, title: b.title ?? undefined, skipCheck: b.force, assignedTo: b.assigned_to });
    res.status(201).json(appt);
  }));
  r.patch('/appointments/:id', h(async (req, res) => {
    const b = z.object({ status: z.enum(['new', 'confirmed', 'cancelled', 'showed', 'noshow']).optional(), start_at: z.string().optional(), notes: z.string().optional(), assigned_to: z.number().int().nullish(), title: z.string().optional() }).parse(req.body);
    const a = found(await one('SELECT a.*, k.duration_min FROM appointments a LEFT JOIN calendars k ON k.id=a.calendar_id WHERE a.id=$1 AND a.location_id=$2', [idParam(req), loc(req)]), 'Appointment');
    const start = b.start_at ? new Date(b.start_at) : new Date(a.start_at);
    const end = new Date(start.getTime() + (a.duration_min ?? 30) * 60_000);
    const row = (await query(`UPDATE appointments SET status=COALESCE($3,status), start_at=$4, end_at=$5, notes=COALESCE($6,notes), title=COALESCE($7,title),
        assigned_to=CASE WHEN $8::boolean THEN $9::bigint ELSE assigned_to END WHERE id=$1 AND location_id=$2 RETURNING *`,
      [a.id, loc(req), b.status ?? null, start, b.start_at ? end : a.end_at, b.notes ?? null, b.title ?? null, b.assigned_to !== undefined, b.assigned_to ?? null])).rows[0];
    if (b.status && b.status !== a.status) {
      await logActivity(loc(req), a.contact_id, 'appointment', `Appointment marked ${b.status}`, { appointmentId: a.id }, uid(req));
      await emit(loc(req), 'appointment_status', a.contact_id, { status: b.status, calendar_id: a.calendar_id });
    }
    res.json(row);
  }));
  r.delete('/appointments/:id', h(async (req, res) => {
    await query('DELETE FROM appointments WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));
  r.get('/blocked-slots', h(async (req, res) => {
    res.json({ items: (await query('SELECT * FROM blocked_slots WHERE location_id=$1 AND end_at > now() ORDER BY start_at', [loc(req)])).rows });
  }));
  r.post('/blocked-slots', h(async (req, res) => {
    const b = z.object({ calendar_id: z.number().int().nullish(), title: str(120).default('Blocked'), start_at: z.string(), end_at: z.string() }).parse(req.body);
    if (new Date(b.end_at) <= new Date(b.start_at)) throw new HttpError(400, 'The end must be after the start.');
    const row = (await query('INSERT INTO blocked_slots(location_id, calendar_id, user_id, title, start_at, end_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [loc(req), b.calendar_id ?? null, uid(req), b.title, b.start_at, b.end_at])).rows[0];
    res.status(201).json(row);
  }));
  r.delete('/blocked-slots/:id', h(async (req, res) => {
    await query('DELETE FROM blocked_slots WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  // ---- Pipelines -------------------------------------------------------------------
  r.get('/pipelines', h(async (req, res) => {
    const pipes = (await query('SELECT * FROM pipelines WHERE location_id=$1 ORDER BY id', [loc(req)])).rows;
    const stages = (await query('SELECT s.* FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.location_id=$1 ORDER BY s.position, s.id', [loc(req)])).rows;
    res.json({ items: pipes.map((p) => ({ ...p, stages: stages.filter((s) => s.pipeline_id === p.id) })) });
  }));
  const pipelineBody = z.object({ name: str(120).min(1), stages: z.array(z.object({ id: z.number().int().optional(), name: str(80).min(1) })).min(1, 'Add at least one stage.') });
  r.post('/pipelines', h(async (req, res) => {
    const b = pipelineBody.parse(req.body);
    const p = await withTransaction(async (db) => {
      const p = (await db.query('INSERT INTO pipelines(location_id, name) VALUES ($1,$2) RETURNING *', [loc(req), b.name])).rows[0];
      for (const [i, s] of b.stages.entries()) await db.query('INSERT INTO pipeline_stages(pipeline_id, name, position) VALUES ($1,$2,$3)', [p.id, s.name, i]);
      return p;
    });
    res.status(201).json(p);
  }));
  r.put('/pipelines/:id', h(async (req, res) => {
    const b = pipelineBody.parse(req.body);
    const p = found(await one('SELECT * FROM pipelines WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Pipeline');
    await withTransaction(async (db) => {
      await db.query('UPDATE pipelines SET name=$2 WHERE id=$1', [p.id, b.name]);
      const keep = b.stages.filter((s) => s.id).map((s) => s.id);
      const removed = (await db.query('SELECT id FROM pipeline_stages WHERE pipeline_id=$1 AND NOT (id = ANY($2::bigint[]))', [p.id, keep])).rows;
      if (removed.length) {
        const used = await db.query('SELECT 1 FROM opportunities WHERE stage_id = ANY($1::bigint[]) LIMIT 1', [removed.map((x) => x.id)]);
        if (used.rowCount) throw new HttpError(409, 'Move the opportunities out of a stage before removing it.');
        await db.query('DELETE FROM pipeline_stages WHERE id = ANY($1::bigint[])', [removed.map((x) => x.id)]);
      }
      for (const [i, s] of b.stages.entries()) {
        if (s.id) await db.query('UPDATE pipeline_stages SET name=$2, position=$3 WHERE id=$1 AND pipeline_id=$4', [s.id, s.name, i, p.id]);
        else await db.query('INSERT INTO pipeline_stages(pipeline_id, name, position) VALUES ($1,$2,$3)', [p.id, s.name, i]);
      }
    });
    res.json({ ok: true });
  }));
  r.delete('/pipelines/:id', h(async (req, res) => {
    await query('DELETE FROM pipelines WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  // ---- Opportunities -----------------------------------------------------------------
  r.get('/opportunities', h(async (req, res) => {
    const params: unknown[] = [loc(req)];
    const where = ['o.location_id=$1'];
    if (req.query.pipeline) { params.push(Number(req.query.pipeline)); where.push(`o.pipeline_id=$${params.length}`); }
    if (req.query.status) { params.push(String(req.query.status)); where.push(`o.status=$${params.length}`); }
    if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(o.name || ' ' || coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) ILIKE $${params.length}`); }
    if (req.session!.onlyAssigned) { params.push(uid(req)); where.push(`o.assigned_to=$${params.length}`); }
    const rows = (await query(`SELECT o.*, s.name AS stage_name, c.first_name, c.last_name, c.email, c.phone, u.name AS assigned_name
      FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id LEFT JOIN contacts c ON c.id=o.contact_id LEFT JOIN users u ON u.id=o.assigned_to
      WHERE ${where.join(' AND ')} ORDER BY o.updated_at DESC LIMIT 1000`, params)).rows;
    res.json({ items: rows });
  }));
  const oppBody = z.object({
    pipeline_id: z.number().int(), stage_id: z.number().int(), contact_id: z.number().int().nullish(), name: str(200).min(1), value: z.number().min(0).default(0),
    status: z.enum(['open', 'won', 'lost', 'abandoned']).default('open'), source: optStr(80), assigned_to: z.number().int().nullish(), lost_reason: optStr(300), custom: z.record(z.unknown()).default({}),
  });
  async function checkStage(pipelineId: number, stageId: number, L: number) {
    found(await one('SELECT s.id FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=$1 AND p.id=$2 AND p.location_id=$3', [stageId, pipelineId, L]), 'Stage');
  }
  r.post('/opportunities', h(async (req, res) => {
    const b = oppBody.parse(req.body);
    await checkStage(b.pipeline_id, b.stage_id, loc(req));
    if (b.contact_id) found(await one('SELECT id FROM contacts WHERE id=$1 AND location_id=$2', [b.contact_id, loc(req)]), 'Contact');
    const o = (await query(`INSERT INTO opportunities(location_id, pipeline_id, stage_id, contact_id, name, value, status, source, assigned_to, lost_reason, custom)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [loc(req), b.pipeline_id, b.stage_id, b.contact_id ?? null, b.name, b.value, b.status, b.source, b.assigned_to ?? uid(req), b.lost_reason, JSON.stringify(b.custom)])).rows[0];
    if (o.contact_id) {
      await logActivity(loc(req), o.contact_id, 'opportunity', `Opportunity "${o.name}" created`, { opportunityId: o.id }, uid(req));
      await emit(loc(req), 'opportunity_created', o.contact_id, { pipeline_id: o.pipeline_id, opportunity_id: o.id });
    }
    res.status(201).json(o);
  }));
  r.patch('/opportunities/:id', h(async (req, res) => {
    const b = oppBody.partial().parse(req.body);
    const o = found(await one('SELECT * FROM opportunities WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Opportunity');
    if (b.stage_id) await checkStage(b.pipeline_id ?? o.pipeline_id, b.stage_id, loc(req));
    const keys = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
    const v = (k: string) => (k === 'custom' ? JSON.stringify({ ...o.custom, ...b.custom }) : (b as any)[k]);
    const stageMoved = b.stage_id && b.stage_id !== o.stage_id;
    const row = (await query(`UPDATE opportunities SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(',')}${keys.length ? ',' : ''} updated_at=now()${stageMoved ? ', stage_changed_at=now()' : ''} WHERE id=$1 AND location_id=$2 RETURNING *`,
      [o.id, loc(req), ...keys.map(v)])).rows[0];
    if (o.contact_id && stageMoved) {
      const s = await one('SELECT name FROM pipeline_stages WHERE id=$1', [b.stage_id]);
      await logActivity(loc(req), o.contact_id, 'opportunity', `"${o.name}" moved to ${s.name}`, { opportunityId: o.id }, uid(req));
      await emit(loc(req), 'stage_changed', o.contact_id, { stage_id: b.stage_id, pipeline_id: row.pipeline_id, opportunity_id: o.id });
    }
    if (o.contact_id && b.status && b.status !== o.status) {
      await logActivity(loc(req), o.contact_id, 'opportunity', `"${o.name}" marked ${b.status}`, { opportunityId: o.id }, uid(req));
      if (b.status === 'won') await query(`UPDATE contacts SET type='customer' WHERE id=$1`, [o.contact_id]);
      await emit(loc(req), 'opportunity_status', o.contact_id, { status: b.status, opportunity_id: o.id });
    }
    res.json(row);
  }));
  r.delete('/opportunities/:id', h(async (req, res) => {
    await query('DELETE FROM opportunities WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    await audit(req, 'deleted', 'opportunity', idParam(req));
    res.json({ ok: true });
  }));
  r.post('/opportunities/bulk', h(async (req, res) => {
    const b = z.object({ ids: z.array(z.number().int()).min(1), stage_id: z.number().int().optional(), status: z.enum(['open', 'won', 'lost', 'abandoned']).optional(), assigned_to: z.number().int().nullish(), delete: z.boolean().optional() }).parse(req.body);
    if (b.delete) await query('DELETE FROM opportunities WHERE location_id=$1 AND id = ANY($2::bigint[])', [loc(req), b.ids]);
    else await query(`UPDATE opportunities SET stage_id=COALESCE($3,stage_id), status=COALESCE($4,status), assigned_to=CASE WHEN $5::boolean THEN $6::bigint ELSE assigned_to END, updated_at=now()
      WHERE location_id=$1 AND id = ANY($2::bigint[])`, [loc(req), b.ids, b.stage_id ?? null, b.status ?? null, b.assigned_to !== undefined, b.assigned_to ?? null]);
    res.json({ ok: true });
  }));

  /** Forecast: open value by stage, weighted by how far along the stage is. */
  r.get('/opportunities-forecast', h(async (req, res) => {
    const rows = (await query(`SELECT p.id AS pipeline_id, p.name AS pipeline, s.id AS stage_id, s.name AS stage, s.position,
        (SELECT count(*) FROM pipeline_stages x WHERE x.pipeline_id=p.id)::int AS stages,
        count(o.id)::int AS n, COALESCE(sum(o.value),0)::float AS value
      FROM pipelines p JOIN pipeline_stages s ON s.pipeline_id=p.id LEFT JOIN opportunities o ON o.stage_id=s.id AND o.status='open'
      WHERE p.location_id=$1 GROUP BY p.id, s.id ORDER BY p.id, s.position`, [loc(req)])).rows;
    res.json({ items: rows.map((r) => ({ ...r, weighted: Math.round(r.value * ((r.position + 1) / (r.stages + 1)) * 100) / 100 })) });
  }));

  return r;
}
