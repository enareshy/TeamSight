import { Router, type Request } from 'express';
import { z } from 'zod';
import { one, query } from '../db.js';
import { audit, gate } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError } from '../util.js';
import { fullName, logActivity, normPhone, upsertContact } from '../contacts-lib.js';
import { emit, enroll } from '../automation.js';
import { sendMessage } from '../messaging.js';
import { crud, optStr, str } from '../crud.js';

export const filterSchema = z.array(z.object({ field: z.string(), op: z.string().default('is'), value: z.any() }));
type Filter = z.infer<typeof filterSchema>[number];

/** Turns smart-list filters into SQL on contacts (alias c). */
export function filterSql(filters: Filter[], params: unknown[]) {
  const parts: string[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  for (const f of filters) {
    const v = f.value;
    switch (f.field) {
      case 'tag':
        parts.push(f.op === 'is_not' ? `NOT (${p(String(v))} = ANY(c.tags))` : `${p(String(v))} = ANY(c.tags)`); break;
      case 'source': case 'type': case 'city': case 'state': case 'company_name':
        parts.push(f.op === 'contains' ? `c.${f.field} ILIKE ${p(`%${v}%`)}` : f.op === 'is_not' ? `c.${f.field} IS DISTINCT FROM ${p(String(v))}` : `c.${f.field} = ${p(String(v))}`); break;
      case 'email': parts.push(f.op === 'is_empty' ? 'c.email IS NULL' : f.op === 'not_empty' ? 'c.email IS NOT NULL' : `c.email ILIKE ${p(`%${v}%`)}`); break;
      case 'phone': parts.push(f.op === 'is_empty' ? 'c.phone IS NULL' : f.op === 'not_empty' ? 'c.phone IS NOT NULL' : `c.phone ILIKE ${p(`%${v}%`)}`); break;
      case 'name': parts.push(`(c.first_name || ' ' || c.last_name) ILIKE ${p(`%${v}%`)}`); break;
      case 'created_after': parts.push(`c.created_at >= ${p(v)}::date`); break;
      case 'created_before': parts.push(`c.created_at < (${p(v)}::date + 1)`); break;
      case 'assigned_to': parts.push(v ? `c.assigned_to = ${p(Number(v))}` : 'c.assigned_to IS NULL'); break;
      case 'dnd': parts.push(v ? 'c.dnd' : 'NOT c.dnd'); break;
      case 'lead_score_min': parts.push(`c.lead_score >= ${p(Number(v))}`); break;
      default:
        if (f.field.startsWith('custom.')) parts.push(`c.custom->>${p(f.field.slice(7))} ${f.op === 'contains' ? 'ILIKE' : '='} ${p(f.op === 'contains' ? `%${v}%` : String(v))}`);
    }
  }
  return parts;
}

const contactBody = z.object({
  first_name: str(80).default(''), last_name: str(80).default(''), email: z.string().trim().toLowerCase().email().or(z.literal('')).nullish().transform((v) => v || null),
  phone: optStr(30), company_name: optStr(160), company_id: z.number().int().nullish(), source: optStr(80), type: z.enum(['lead', 'customer']).default('lead'),
  tags: z.array(z.string().trim().min(1)).default([]), custom: z.record(z.unknown()).default({}), date_of_birth: z.string().nullish().transform((v) => v || null),
  address: optStr(300), city: optStr(100), state: optStr(100), postal_code: optStr(20), country: optStr(60), website: optStr(300), timezone: optStr(60),
  dnd: z.boolean().default(false), dnd_channels: z.array(z.string()).default([]), assigned_to: z.number().int().nullish(), lead_score: z.number().int().default(0),
});

/** Where-clause for contacts this person may see (users limited to "only assigned"). */
function scope(req: Request, params: unknown[]) {
  params.push(loc(req));
  let w = `c.location_id = $${params.length}`;
  if (req.session!.onlyAssigned) { params.push(uid(req)); w += ` AND c.assigned_to = $${params.length}`; }
  return w;
}

async function contactFor(req: Request, id: number) {
  const params: unknown[] = [];
  const w = scope(req, params);
  params.push(id);
  return found(await one(`SELECT * FROM contacts c WHERE ${w} AND c.id = $${params.length}`, params), 'Contact');
}

function csvEscape(v: unknown) {
  const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(';') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function contactsRouter() {
  const r = Router();
  r.use(['/contacts', '/companies', '/smart-lists', '/tasks', '/imports'], gate('contacts'));

  r.get('/contacts', h(async (req, res) => {
    const params: unknown[] = [];
    const where = [scope(req, params)];
    where.push(req.query.deleted === '1' ? 'c.deleted_at IS NOT NULL' : 'c.deleted_at IS NULL');
    const q = String(req.query.q ?? '').trim();
    if (q) { params.push(`%${q}%`); where.push(`(c.first_name || ' ' || c.last_name || ' ' || coalesce(c.email,'') || ' ' || coalesce(c.phone,'') || ' ' || coalesce(c.company_name,'')) ILIKE $${params.length}`); }
    let filters: Filter[] = [];
    if (req.query.smartList) {
      const sl = await one('SELECT filters FROM smart_lists WHERE id=$1 AND location_id=$2', [Number(req.query.smartList), loc(req)]);
      if (sl) filters = sl.filters;
    }
    if (typeof req.query.filters === 'string') filters = filters.concat(filterSchema.parse(JSON.parse(req.query.filters)));
    where.push(...filterSql(filters, params));
    const sorts: Record<string, string> = { created: 'c.created_at DESC', name: 'c.first_name, c.last_name', activity: 'c.updated_at DESC', score: 'c.lead_score DESC' };
    const order = sorts[String(req.query.sort ?? 'created')] ?? sorts.created;
    const page = Math.max(1, Number(req.query.page ?? 1)); const size = Math.min(200, Math.max(1, Number(req.query.size ?? 25)));
    const total = (await one(`SELECT count(*)::int AS n FROM contacts c WHERE ${where.join(' AND ')}`, params)).n;
    params.push(size, (page - 1) * size);
    const rows = (await query(`SELECT c.*, u.name AS assigned_name FROM contacts c LEFT JOIN users u ON u.id=c.assigned_to
      WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    res.json({ items: rows, total, page, size });
  }));

  r.post('/contacts', h(async (req, res) => {
    const b = contactBody.parse(req.body);
    if (!b.first_name && !b.last_name && !b.email && !b.phone) throw new HttpError(400, 'Add at least a name, email or phone.');
    const dup = b.email ? await one('SELECT id FROM contacts WHERE location_id=$1 AND lower(email)=$2 AND deleted_at IS NULL', [loc(req), b.email]) : null;
    if (dup) throw new HttpError(409, 'A contact with this email already exists.');
    const row = (await query(`INSERT INTO contacts(location_id, first_name, last_name, email, phone, company_name, company_id, source, type, tags, custom, date_of_birth,
        address, city, state, postal_code, country, website, timezone, dnd, dnd_channels, assigned_to, lead_score)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
      [loc(req), b.first_name, b.last_name, b.email, normPhone(b.phone), b.company_name, b.company_id ?? null, b.source ?? 'manual', b.type, b.tags, JSON.stringify(b.custom), b.date_of_birth,
        b.address, b.city, b.state, b.postal_code, b.country, b.website, b.timezone, b.dnd, b.dnd_channels, b.assigned_to ?? null, b.lead_score])).rows[0];
    await query('INSERT INTO tags(location_id, name) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [loc(req), b.tags]);
    await logActivity(loc(req), row.id, 'contact_created', 'Contact added by hand', {}, uid(req));
    await audit(req, 'created', 'contact', row.id);
    await emit(loc(req), 'contact_created', row.id, { source: row.source });
    for (const t of b.tags) await emit(loc(req), 'tag_added', row.id, { tag: t });
    res.status(201).json(row);
  }));

  r.get('/contacts/export.csv', h(async (req, res) => {
    const params: unknown[] = [];
    const w = scope(req, params);
    const rows = (await query(`SELECT * FROM contacts c WHERE ${w} AND c.deleted_at IS NULL ORDER BY c.id`, params)).rows;
    const cols = ['first_name', 'last_name', 'email', 'phone', 'company_name', 'source', 'type', 'tags', 'city', 'state', 'country', 'date_of_birth', 'created_at'];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="contacts.csv"');
    res.send([cols.join(','), ...rows.map((row) => cols.map((c) => csvEscape(row[c])).join(','))].join('\n'));
  }));

  r.post('/contacts/import', h(async (req, res) => {
    const b = z.object({ csv: z.string().max(5_000_000), filename: str(200).default('import.csv'), mapping: z.record(z.string()).default({}), tags: z.array(z.string()).default([]) }).parse(req.body);
    const rows = parseCsv(b.csv);
    if (rows.length < 2) throw new HttpError(400, 'The file needs a header row and at least one contact.');
    const header = rows[0].map((h) => h.trim().toLowerCase());
    const guess: Record<string, string[]> = {
      first_name: ['first name', 'first_name', 'firstname', 'given name'], last_name: ['last name', 'last_name', 'lastname', 'surname'],
      name: ['name', 'full name', 'full_name'], email: ['email', 'e-mail', 'email address'], phone: ['phone', 'mobile', 'phone number', 'whatsapp'],
      company_name: ['company', 'company name', 'business'], source: ['source'], tags: ['tags', 'tag'], city: ['city'],
    };
    const col = (field: string) => {
      const mapped = Object.entries(b.mapping).find(([, f]) => f === field)?.[0];
      if (mapped) return header.indexOf(mapped.toLowerCase());
      return header.findIndex((h) => guess[field]?.includes(h));
    };
    const idx = Object.fromEntries(Object.keys(guess).map((f) => [f, col(f)]));
    let created = 0, updated = 0, errors = 0; const ids: number[] = [];
    for (const row of rows.slice(1)) {
      const get = (f: string) => (idx[f] >= 0 ? row[idx[f]]?.trim() : '') || undefined;
      const email = get('email'); const phone = get('phone');
      if (!email && !phone && !get('name') && !get('first_name')) { errors++; continue; }
      try {
        const tags = [...b.tags, ...(get('tags')?.split(/[;|]/).map((t) => t.trim()).filter(Boolean) ?? [])];
        const out = await upsertContact(loc(req), { name: get('name'), first_name: get('first_name'), last_name: get('last_name'), email: email && /@/.test(email) ? email : null, phone, company_name: get('company_name'), source: get('source') ?? 'import', tags });
        if (get('city')) await query('UPDATE contacts SET city=COALESCE(city,$2) WHERE id=$1', [out.contact.id, get('city')]);
        out.created ? created++ : updated++;
        if (out.created) ids.push(out.contact.id);
      } catch { errors++; }
    }
    const imp = (await query('INSERT INTO imports(location_id, user_id, filename, created_count, updated_count, error_count, contact_ids) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [loc(req), uid(req), b.filename, created, updated, errors, ids])).rows[0];
    await audit(req, 'imported', 'contacts', imp.id, { created, updated, errors });
    res.json(imp);
  }));

  r.get('/imports', h(async (req, res) => {
    res.json({ items: (await query('SELECT id, filename, created_count, updated_count, error_count, reverted_at, created_at FROM imports WHERE location_id=$1 ORDER BY id DESC', [loc(req)])).rows });
  }));

  r.post('/imports/:id/revert', h(async (req, res) => {
    const imp = found(await one('SELECT * FROM imports WHERE id=$1 AND location_id=$2 AND reverted_at IS NULL', [idParam(req), loc(req)]), 'Import');
    await query('UPDATE contacts SET deleted_at=now() WHERE location_id=$1 AND id = ANY($2::bigint[])', [loc(req), imp.contact_ids]);
    await query('UPDATE imports SET reverted_at=now() WHERE id=$1', [imp.id]);
    await audit(req, 'reverted', 'import', imp.id);
    res.json({ ok: true, removed: imp.contact_ids.length });
  }));

  r.post('/contacts/bulk', h(async (req, res) => {
    const b = z.object({
      ids: z.array(z.number().int()).min(1).max(5000),
      action: z.enum(['add_tag', 'remove_tag', 'delete', 'restore', 'assign', 'add_to_workflow', 'send_sms', 'send_email', 'set_dnd']),
      value: z.any().optional(), subject: z.string().optional(),
    }).parse(req.body);
    const params: unknown[] = [];
    const w = scope(req, params);
    params.push(b.ids);
    const ids = (await query(`SELECT id FROM contacts c WHERE ${w} AND c.id = ANY($${params.length}::bigint[])`, params)).rows.map((x) => x.id as number);
    let done = 0;
    for (const id of ids) {
      switch (b.action) {
        case 'add_tag':
          await query('UPDATE contacts SET tags = ARRAY(SELECT DISTINCT unnest(tags || ARRAY[$2]::text[])), updated_at=now() WHERE id=$1', [id, String(b.value)]);
          await emit(loc(req), 'tag_added', id, { tag: String(b.value) }); break;
        case 'remove_tag': await query('UPDATE contacts SET tags = array_remove(tags, $2), updated_at=now() WHERE id=$1', [id, String(b.value)]); break;
        case 'delete': await query('UPDATE contacts SET deleted_at=now() WHERE id=$1', [id]); break;
        case 'restore': await query('UPDATE contacts SET deleted_at=NULL WHERE id=$1', [id]); break;
        case 'assign': await query('UPDATE contacts SET assigned_to=$2 WHERE id=$1', [id, b.value ? Number(b.value) : null]); break;
        case 'set_dnd': await query('UPDATE contacts SET dnd=$2 WHERE id=$1', [id, !!b.value]); break;
        case 'add_to_workflow': await enroll(loc(req), Number(b.value), id, { manual: true }); break;
        case 'send_sms': case 'send_email':
          await sendMessage({ locationId: loc(req), contactId: id, channel: b.action === 'send_sms' ? 'sms' : 'email', body: String(b.value ?? ''), subject: b.subject, userId: uid(req), source: 'bulk' }); break;
      }
      done++;
    }
    if (b.action === 'add_tag') await query('INSERT INTO tags(location_id, name) VALUES ($1,$2) ON CONFLICT DO NOTHING', [loc(req), String(b.value)]);
    await audit(req, `bulk_${b.action}`, 'contacts', null, { count: done });
    res.json({ ok: true, count: done });
  }));

  r.get('/contacts/:id', h(async (req, res) => {
    const c = await contactFor(req, idParam(req));
    const L = loc(req);
    const [notes, tasks, activities, appointments, opportunities, invoices, conv, runs, forms, docs] = await Promise.all([
      query('SELECT n.*, u.name AS user_name FROM notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.contact_id=$1 AND n.location_id=$2 ORDER BY n.id DESC', [c.id, L]),
      query('SELECT t.*, u.name AS assigned_name FROM tasks t LEFT JOIN users u ON u.id=t.assigned_to WHERE t.contact_id=$1 AND t.location_id=$2 ORDER BY t.done_at NULLS FIRST, t.due_at', [c.id, L]),
      query('SELECT * FROM activities WHERE contact_id=$1 AND location_id=$2 ORDER BY id DESC LIMIT 100', [c.id, L]),
      query('SELECT a.*, k.name AS calendar_name FROM appointments a LEFT JOIN calendars k ON k.id=a.calendar_id WHERE a.contact_id=$1 AND a.location_id=$2 ORDER BY a.start_at DESC', [c.id, L]),
      query('SELECT o.*, s.name AS stage_name, p.name AS pipeline_name FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id JOIN pipelines p ON p.id=o.pipeline_id WHERE o.contact_id=$1 AND o.location_id=$2 ORDER BY o.id DESC', [c.id, L]),
      query('SELECT id, kind, number, status, total, amount_paid, issue_date FROM invoices WHERE contact_id=$1 AND location_id=$2 ORDER BY id DESC', [c.id, L]),
      one('SELECT id FROM conversations WHERE contact_id=$1 AND location_id=$2', [c.id, L]),
      query(`SELECT r.id, r.status, r.step_index, r.created_at, w.name FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id WHERE r.contact_id=$1 AND r.location_id=$2 ORDER BY r.id DESC`, [c.id, L]),
      query('SELECT s.id, s.created_at, f.name FROM form_submissions s JOIN forms f ON f.id=s.form_id WHERE s.contact_id=$1 AND s.location_id=$2 ORDER BY s.id DESC', [c.id, L]),
      query('SELECT id, title, status, created_at FROM documents WHERE contact_id=$1 AND location_id=$2 ORDER BY id DESC', [c.id, L]),
    ]);
    const company = c.company_id ? await one('SELECT * FROM companies WHERE id=$1', [c.company_id]) : null;
    res.json({
      contact: { ...c, name: fullName(c) }, company, notes: notes.rows, tasks: tasks.rows, activities: activities.rows, appointments: appointments.rows,
      opportunities: opportunities.rows, invoices: invoices.rows, conversationId: conv?.id ?? null, workflows: runs.rows, submissions: forms.rows, documents: docs.rows,
    });
  }));

  r.patch('/contacts/:id', h(async (req, res) => {
    const c = await contactFor(req, idParam(req));
    const b = contactBody.partial().parse(req.body);
    if (b.phone !== undefined) b.phone = normPhone(b.phone);
    const keys = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
    const val = (k: string) => (k === 'custom' ? JSON.stringify({ ...c.custom, ...(b.custom ?? {}) }) : (b as any)[k]);
    const row = (await query(`UPDATE contacts SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(',')}${keys.length ? ',' : ''} updated_at=now() WHERE id=$1 AND location_id=$2 RETURNING *`,
      [c.id, loc(req), ...keys.map(val)])).rows[0];
    if (b.tags) {
      await query('INSERT INTO tags(location_id, name) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [loc(req), b.tags]);
      for (const t of b.tags.filter((t) => !c.tags.includes(t))) await emit(loc(req), 'tag_added', c.id, { tag: t });
      for (const t of c.tags.filter((t: string) => !b.tags!.includes(t))) await emit(loc(req), 'tag_removed', c.id, { tag: t });
    }
    await audit(req, 'updated', 'contact', c.id, { fields: keys });
    res.json(row);
  }));

  r.delete('/contacts/:id', h(async (req, res) => {
    const c = await contactFor(req, idParam(req));
    await query('UPDATE contacts SET deleted_at=now() WHERE id=$1', [c.id]);
    await audit(req, 'deleted', 'contact', c.id);
    res.json({ ok: true });
  }));

  r.post('/contacts/:id/restore', h(async (req, res) => {
    await query('UPDATE contacts SET deleted_at=NULL WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  r.post('/contacts/:id/notes', h(async (req, res) => {
    const c = await contactFor(req, idParam(req));
    const { body } = z.object({ body: str(10000).min(1) }).parse(req.body);
    const n = (await query('INSERT INTO notes(location_id, contact_id, user_id, body) VALUES ($1,$2,$3,$4) RETURNING *', [loc(req), c.id, uid(req), body])).rows[0];
    await logActivity(loc(req), c.id, 'note', 'Note added', {}, uid(req));
    res.status(201).json(n);
  }));
  r.delete('/contacts/:id/notes/:noteId', h(async (req, res) => {
    await query('DELETE FROM notes WHERE id=$1 AND contact_id=$2 AND location_id=$3', [idParam(req, 'noteId'), idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  r.post('/contacts/:id/workflows', h(async (req, res) => {
    const c = await contactFor(req, idParam(req));
    const { workflowId } = z.object({ workflowId: z.number().int() }).parse(req.body);
    const runId = await enroll(loc(req), workflowId, c.id, { manual: true });
    if (!runId) throw new HttpError(409, 'This contact has already been through that workflow and it does not allow re-entry.');
    res.json({ runId });
  }));

  // ---- Tasks (all contacts) ------------------------------------------------------
  r.get('/tasks', h(async (req, res) => {
    const params: unknown[] = [loc(req)];
    const where = ['t.location_id=$1'];
    if (req.query.status === 'open') where.push('t.done_at IS NULL');
    if (req.query.status === 'done') where.push('t.done_at IS NOT NULL');
    if (req.query.mine === '1' || req.session!.onlyAssigned) { params.push(uid(req)); where.push(`t.assigned_to=$${params.length}`); }
    const rows = (await query(`SELECT t.*, u.name AS assigned_name, c.first_name, c.last_name FROM tasks t LEFT JOIN users u ON u.id=t.assigned_to LEFT JOIN contacts c ON c.id=t.contact_id
      WHERE ${where.join(' AND ')} ORDER BY t.done_at NULLS FIRST, t.due_at NULLS LAST LIMIT 500`, params)).rows;
    res.json({ items: rows });
  }));
  const taskBody = z.object({ title: str(200).min(1), body: str(5000).default(''), due_at: z.string().nullish(), assigned_to: z.number().int().nullish(), contact_id: z.number().int().nullish(), done: z.boolean().optional() });
  r.post('/tasks', h(async (req, res) => {
    const b = taskBody.parse(req.body);
    if (b.contact_id) await contactFor(req, b.contact_id);
    const t = (await query('INSERT INTO tasks(location_id, contact_id, title, body, due_at, assigned_to, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [loc(req), b.contact_id ?? null, b.title, b.body, b.due_at || null, b.assigned_to ?? uid(req), uid(req)])).rows[0];
    if (b.contact_id) await logActivity(loc(req), b.contact_id, 'task', `Task "${b.title}" added`, {}, uid(req));
    res.status(201).json(t);
  }));
  r.patch('/tasks/:id', h(async (req, res) => {
    const b = taskBody.partial().parse(req.body);
    const t = found((await query(`UPDATE tasks SET title=COALESCE($3,title), body=COALESCE($4,body), due_at=CASE WHEN $5::boolean THEN $6::timestamptz ELSE due_at END,
        assigned_to=CASE WHEN $7::boolean THEN $8::bigint ELSE assigned_to END, done_at=CASE WHEN $9::boolean IS NULL THEN done_at WHEN $9 THEN now() ELSE NULL END
      WHERE id=$1 AND location_id=$2 RETURNING *`,
      [idParam(req), loc(req), b.title ?? null, b.body ?? null, b.due_at !== undefined, b.due_at || null, b.assigned_to !== undefined, b.assigned_to ?? null, b.done ?? null])).rows[0]);
    res.json(t);
  }));
  r.delete('/tasks/:id', h(async (req, res) => {
    await query('DELETE FROM tasks WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  r.use(crud('/companies', 'companies', { name: str(160).min(1), phone: optStr(30), email: optStr(200), website: optStr(300), address: optStr(300), industry: optStr(100) }, { search: ['name', 'email', 'industry'], order: 'name' }));
  r.use(crud('/smart-lists', 'smart_lists', { name: str(80).min(1), filters: filterSchema.default([]), shared: z.boolean().default(true) }, { json: ['filters'], order: 'name' }));

  return r;
}
