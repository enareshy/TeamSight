/**
 * Sending and receiving messages on every channel. By default ("log" provider) outbound messages
 * are printed and stored in outbound_log; real providers plug in at deliver().
 */
import { one, query } from './db.js';
import { fullName, logActivity } from './contacts-lib.js';
import { merge } from './util.js';

export const CHANNELS = ['sms', 'email', 'whatsapp', 'facebook', 'instagram', 'gbp', 'live_chat', 'call', 'comment'] as const;
export type Channel = (typeof CHANNELS)[number];

async function deliver(locationId: number, channel: string, to: string, subject: string | null, body: string) {
  const provider = process.env.MESSAGING_PROVIDER ?? 'log';
  if (process.env.NODE_ENV !== 'test') console.log(`[message:${provider}] ${channel} -> ${to}: ${subject ? `${subject} | ` : ''}${body.slice(0, 120)}`);
  await query('INSERT INTO outbound_log(location_id, channel, recipient, subject, body, provider) VALUES ($1,$2,$3,$4,$5,$6)',
    [locationId, channel, to, subject, body, provider]);
  return 'delivered';
}

export async function conversationFor(locationId: number, contactId: number) {
  return (await query(
    `INSERT INTO conversations(location_id, contact_id) VALUES ($1,$2)
     ON CONFLICT (location_id, contact_id) DO UPDATE SET archived = false RETURNING *`, [locationId, contactId])).rows[0];
}

/** Fills {{contact.*}}, {{location.*}}, {{custom_values.*}} and {{user.*}} for a contact. */
export async function mergeFor(locationId: number, contactId: number | null, text: string, userId?: number | null) {
  const location = await one('SELECT name, email, phone, website, address, city, google_review_url FROM locations WHERE id=$1', [locationId]);
  const contact = contactId ? await one('SELECT * FROM contacts WHERE id=$1 AND location_id=$2', [contactId, locationId]) : null;
  const cv = Object.fromEntries((await query('SELECT key, value FROM custom_values WHERE location_id=$1', [locationId])).rows.map((r) => [r.key, r.value]));
  const user = userId ? await one('SELECT name, email, phone FROM users WHERE id=$1', [userId]) : null;
  return merge(text, {
    contact: contact ? { ...contact, ...contact.custom, name: fullName(contact), full_name: fullName(contact) } : undefined,
    location: location ?? undefined, custom_values: cv, user: user ?? undefined,
  });
}

export async function sendMessage(opts: {
  locationId: number; contactId: number; channel: string; body: string; subject?: string | null;
  userId?: number | null; source?: string; skipMerge?: boolean;
}) {
  const contact = await one('SELECT * FROM contacts WHERE id=$1 AND location_id=$2 AND deleted_at IS NULL', [opts.contactId, opts.locationId]);
  if (!contact) throw new Error('Contact not found');
  const conv = await conversationFor(opts.locationId, contact.id);
  const body = opts.skipMerge ? opts.body : await mergeFor(opts.locationId, contact.id, opts.body, opts.userId);
  const subject = opts.subject ? (opts.skipMerge ? opts.subject : await mergeFor(opts.locationId, contact.id, opts.subject, opts.userId)) : null;
  let status = 'sent';
  if (opts.channel === 'comment') status = 'internal';
  else if (contact.dnd || (contact.dnd_channels ?? []).includes(opts.channel)) status = 'blocked_dnd';
  else {
    const to = opts.channel === 'email' ? contact.email : ['sms', 'whatsapp', 'call'].includes(opts.channel) ? contact.phone : fullName(contact);
    if (!to) status = 'failed_no_address';
    else status = await deliver(opts.locationId, opts.channel, to, subject, body);
  }
  const msg = (await query(
    `INSERT INTO messages(location_id, conversation_id, contact_id, direction, channel, subject, body, status, user_id, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [opts.locationId, conv.id, contact.id, opts.channel === 'comment' ? 'internal' : 'outbound', opts.channel, subject, body, status, opts.userId ?? null, opts.source ?? 'app'])).rows[0];
  await query('UPDATE conversations SET last_channel=$2, last_preview=$3, last_message_at=now() WHERE id=$1', [conv.id, opts.channel, body.slice(0, 140)]);
  if (opts.channel !== 'comment') await logActivity(opts.locationId, contact.id, 'message_out', `${opts.channel.toUpperCase()} sent${status !== 'sent' && status !== 'delivered' ? ` (${status.replace(/_/g, ' ')})` : ''}`, { messageId: msg.id }, opts.userId);
  return msg;
}

/** Stores an inbound message (from the chat widget, a provider webhook or the API). */
export async function receiveMessage(locationId: number, contactId: number, channel: string, body: string, subject?: string | null) {
  const conv = await conversationFor(locationId, contactId);
  const msg = (await query(
    `INSERT INTO messages(location_id, conversation_id, contact_id, direction, channel, subject, body, status)
     VALUES ($1,$2,$3,'inbound',$4,$5,$6,'received') RETURNING *`, [locationId, conv.id, contactId, channel, subject ?? null, body])).rows[0];
  await query('UPDATE conversations SET unread_count = unread_count + 1, last_channel=$2, last_preview=$3, last_message_at=now() WHERE id=$1', [conv.id, channel, body.slice(0, 140)]);
  await logActivity(locationId, contactId, 'message_in', `${channel.toUpperCase()} received`, { messageId: msg.id });
  return { msg, conversation: conv };
}

export async function notifyTeam(locationId: number, title: string, body: string, link?: string, userId?: number | null) {
  if (userId) {
    await query('INSERT INTO notifications(location_id, user_id, title, body, link) VALUES ($1,$2,$3,$4,$5)', [locationId, userId, title, body, link ?? null]);
    return;
  }
  await query(
    `INSERT INTO notifications(location_id, user_id, title, body, link)
     SELECT $1, user_id, $2, $3, $4 FROM location_users WHERE location_id = $1`, [locationId, title, body, link ?? null]);
}
