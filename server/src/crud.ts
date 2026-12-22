import { Router } from 'express';
import { z, type ZodRawShape } from 'zod';
import { query } from './db.js';
import { h, idParam, loc, found } from './http.js';
import { audit } from './auth.js';

export interface CrudOptions {
  /** Columns stored as JSONB (sent through JSON.stringify so arrays stay JSON). */
  json?: string[];
  order?: string;
  search?: string[];
  /** Fill server-side columns on create (slug, token, ...). */
  onCreate?: (data: Record<string, unknown>, locationId: number) => Promise<Record<string, unknown>> | Record<string, unknown>;
  afterCreate?: (row: any, locationId: number) => Promise<void>;
  readOnly?: boolean;
}

/**
 * List / get / create / update / delete for a table whose rows belong to a sub-account.
 * Body keys are column names; only keys in the zod shape are written.
 */
export function crud(path: string, table: string, shape: ZodRawShape, opts: CrudOptions = {}) {
  const r = Router();
  const full = z.object(shape);
  const partial = full.partial();
  const json = new Set(opts.json ?? []);
  const val = (k: string, v: unknown) => (json.has(k) ? JSON.stringify(v) : v);

  r.get(path, h(async (req, res) => {
    const params: unknown[] = [loc(req)];
    let where = 'location_id = $1';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q && opts.search?.length) {
      params.push(`%${q}%`);
      where += ` AND (${opts.search.map((c) => `${c}::text ILIKE $${params.length}`).join(' OR ')})`;
    }
    const rows = (await query(`SELECT * FROM ${table} WHERE ${where} ORDER BY ${opts.order ?? 'id DESC'} LIMIT 500`, params)).rows;
    res.json({ items: rows });
  }));

  r.get(`${path}/:id`, h(async (req, res) => {
    res.json(found((await query(`SELECT * FROM ${table} WHERE id = $1 AND location_id = $2`, [idParam(req), loc(req)])).rows[0]));
  }));

  if (opts.readOnly) return r;

  r.post(path, h(async (req, res) => {
    let data: Record<string, unknown> = full.parse(req.body);
    if (opts.onCreate) data = { ...data, ...(await opts.onCreate(data, loc(req))) };
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const row = (await query(
      `INSERT INTO ${table}(location_id, ${keys.join(',')}) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(',')}) RETURNING *`,
      [loc(req), ...keys.map((k) => val(k, data[k]))])).rows[0];
    await audit(req, 'created', table, row.id);
    if (opts.afterCreate) await opts.afterCreate(row, loc(req));
    res.status(201).json(row);
  }));

  r.patch(`${path}/:id`, h(async (req, res) => {
    const data: Record<string, unknown> = partial.parse(req.body);
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    if (!keys.length) return res.json(found((await query(`SELECT * FROM ${table} WHERE id=$1 AND location_id=$2`, [idParam(req), loc(req)])).rows[0]));
    const row = found((await query(
      `UPDATE ${table} SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE id = $1 AND location_id = $2 RETURNING *`,
      [idParam(req), loc(req), ...keys.map((k) => val(k, data[k]))])).rows[0]);
    await audit(req, 'updated', table, row.id, { fields: keys });
    res.json(row);
  }));

  r.delete(`${path}/:id`, h(async (req, res) => {
    const row = found((await query(`DELETE FROM ${table} WHERE id = $1 AND location_id = $2 RETURNING id`, [idParam(req), loc(req)])).rows[0]);
    await audit(req, 'deleted', table, row.id);
    res.json({ ok: true });
  }));

  return r;
}

export const str = (max = 500) => z.string().trim().max(max);
export const optStr = (max = 500) => z.string().trim().max(max).nullish().transform((v) => (v === '' ? null : v));
export const url = () => z.string().trim().max(2000).refine((v) => v === '' || /^https?:\/\//.test(v), 'Links should start with https://');
