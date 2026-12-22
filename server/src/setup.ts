import type { PoolClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { businessViewUrl, sha256, token } from './util.js';

export const newPublicId = () => randomBytes(15).toString('base64url').replace(/[-_]/g, 'x').slice(0, 20);

/** Creates a sub-account with the starting pipeline, templates and the BusinessView menu link. */
export async function createLocation(db: PoolClient, agencyId: number, userId: number, input: { name: string; email?: string | null; phone?: string | null }) {
  const loc = (await db.query(
    `INSERT INTO locations(public_id, agency_id, name, email, phone) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [newPublicId(), agencyId, input.name, input.email ?? null, input.phone ?? null])).rows[0];
  await db.query(`INSERT INTO location_users(location_id, user_id, role) VALUES ($1,$2,'admin') ON CONFLICT DO NOTHING`, [loc.id, userId]);
  const p = (await db.query(`INSERT INTO pipelines(location_id, name) VALUES ($1,'Sales pipeline') RETURNING id`, [loc.id])).rows[0];
  const stages = ['New lead', 'Contacted', 'Appointment booked', 'Proposal sent', 'Negotiation'];
  for (const [i, s] of stages.entries()) await db.query('INSERT INTO pipeline_stages(pipeline_id, name, position) VALUES ($1,$2,$3)', [p.id, s, i]);
  await db.query(
    `INSERT INTO menu_links(agency_id, location_id, name, url, icon, open_mode, position)
     SELECT $1, NULL, 'BusinessView', $2, 'briefcase', 'new_tab', 0
     WHERE NOT EXISTS (SELECT 1 FROM menu_links WHERE agency_id=$1 AND location_id IS NULL AND name='BusinessView')`,
    [agencyId, businessViewUrl()]);
  const values = [['business_name', 'Business name', input.name], ['business_phone', 'Business phone', input.phone ?? ''], ['booking_link', 'Booking link', '']];
  for (const [k, n, v] of values) await db.query('INSERT INTO custom_values(location_id, key, name, value) VALUES ($1,$2,$3,$4)', [loc.id, k, n, v]);
  const templates = [
    ['sms', 'Thanks for reaching out', null, 'Hi {{contact.first_name}}, thanks for contacting {{location.name}}. How can we help you today?'],
    ['sms', 'Missed call text back', null, 'Sorry we missed your call! This is {{location.name}}. How can we help?'],
    ['email', 'Welcome email', 'Welcome to {{location.name}}', 'Hi {{contact.first_name}},\n\nThank you for getting in touch. We will reply shortly.\n\n{{user.name}}\n{{location.name}}'],
    ['snippet', 'Our address', null, 'You can find us at {{location.address}}, {{location.city}}.'],
  ];
  for (const [kind, name, subject, body] of templates)
    await db.query('INSERT INTO templates(location_id, kind, name, subject, body) VALUES ($1,$2,$3,$4,$5)', [loc.id, kind, name, subject, body]);
  return loc;
}

/** Makes a fresh private API token for a sub-account; returns it once. */
export async function rotateApiToken(db: PoolClient | { query: PoolClient['query'] }, locationId: number) {
  const t = `ts_pit_${token(24)}`;
  await db.query('UPDATE locations SET api_token_hash=$2, api_token_hint=$3 WHERE id=$1', [locationId, sha256(t), t.slice(-4)]);
  return t;
}
