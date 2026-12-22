import { one, query } from './db.js';

export interface ContactInput {
  first_name?: string; last_name?: string; name?: string; email?: string | null; phone?: string | null;
  source?: string | null; tags?: string[]; company_name?: string | null; custom?: Record<string, unknown>;
}

export function splitName(name?: string) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return { first_name: parts[0] ?? '', last_name: parts.slice(1).join(' ') };
}

export function normPhone(p?: string | null) {
  if (!p) return null;
  const d = p.replace(/[^0-9+]/g, '');
  if (!d) return null;
  if (d.startsWith('+')) return d;
  if (d.length === 10) return `+91${d}`;
  if (d.length === 12 && d.startsWith('91')) return `+${d}`;
  return d;
}

export async function logActivity(locationId: number, contactId: number | null, kind: string, text: string, meta: Record<string, unknown> = {}, userId?: number | null) {
  await query('INSERT INTO activities(location_id, contact_id, kind, text, meta, user_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [locationId, contactId, kind, text, JSON.stringify(meta), userId ?? null]);
}

/** Finds a live contact by email or phone, or creates one. Returns the row and whether it is new. */
export async function upsertContact(locationId: number, input: ContactInput) {
  const email = input.email?.trim().toLowerCase() || null;
  const phone = normPhone(input.phone);
  const names = input.name ? splitName(input.name) : { first_name: input.first_name ?? '', last_name: input.last_name ?? '' };
  let existing = null as any;
  if (email) existing = await one('SELECT * FROM contacts WHERE location_id=$1 AND lower(email)=$2 AND deleted_at IS NULL LIMIT 1', [locationId, email]);
  if (!existing && phone) existing = await one('SELECT * FROM contacts WHERE location_id=$1 AND phone=$2 AND deleted_at IS NULL LIMIT 1', [locationId, phone]);
  if (existing) {
    const row = (await query(
      `UPDATE contacts SET first_name = COALESCE(NULLIF(first_name,''), $3), last_name = COALESCE(NULLIF(last_name,''), $4),
         email = COALESCE(email, $5), phone = COALESCE(phone, $6), company_name = COALESCE(company_name, $7),
         tags = ARRAY(SELECT DISTINCT unnest(tags || $8::text[])), custom = custom || $9::jsonb, updated_at = now()
       WHERE id = $1 AND location_id = $2 RETURNING *`,
      [existing.id, locationId, names.first_name, names.last_name, email, phone, input.company_name ?? null, input.tags ?? [], JSON.stringify(input.custom ?? {})])).rows[0];
    return { contact: row, created: false };
  }
  const row = (await query(
    `INSERT INTO contacts(location_id, first_name, last_name, email, phone, source, tags, company_name, custom)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [locationId, names.first_name, names.last_name, email, phone, input.source ?? null, input.tags ?? [], input.company_name ?? null, JSON.stringify(input.custom ?? {})])).rows[0];
  await query('INSERT INTO tags(location_id, name) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [locationId, input.tags ?? []]);
  await logActivity(locationId, row.id, 'contact_created', `Contact created${input.source ? ` from ${input.source}` : ''}`);
  return { contact: row, created: true };
}

export const fullName = (c: { first_name?: string; last_name?: string; email?: string | null; phone?: string | null }) =>
  `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || c.email || c.phone || 'Unnamed contact';
