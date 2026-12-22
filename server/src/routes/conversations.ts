import { Router } from 'express';
import { z } from 'zod';
import { one, query } from '../db.js';
import { gate } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError, uniqueSlug, publicOrigin } from '../util.js';
import { CHANNELS, receiveMessage, sendMessage } from '../messaging.js';
import { fullName, logActivity } from '../contacts-lib.js';
import { emit, stopOnReply } from '../automation.js';
import { generate, knowledge } from '../ai.js';
import { crud, optStr, str } from '../crud.js';

export function conversationsRouter() {
  const r = Router();
  r.use(['/conversations', '/manual-actions', '/templates', '/trigger-links'], gate('conversations'));

  r.get('/conversations', h(async (req, res) => {
    const params: unknown[] = [loc(req)];
    const where = ['v.location_id=$1', 'c.deleted_at IS NULL'];
    const tab = String(req.query.tab ?? 'all');
    if (tab === 'unread') where.push('v.unread_count > 0');
    if (tab === 'starred') where.push('v.starred');
    if (tab === 'archived') where.push('v.archived'); else where.push('NOT v.archived');
    if (tab === 'mine' || req.session!.onlyAssigned) { params.push(uid(req)); where.push(`(v.assigned_to=$${params.length} OR c.assigned_to=$${params.length})`); }
    if (req.query.channel) { params.push(String(req.query.channel)); where.push(`v.last_channel=$${params.length}`); }
    if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(c.first_name || ' ' || c.last_name || ' ' || coalesce(c.email,'') || ' ' || coalesce(c.phone,'') || ' ' || v.last_preview) ILIKE $${params.length}`); }
    const rows = (await query(`SELECT v.*, c.first_name, c.last_name, c.email, c.phone, u.name AS assigned_name FROM conversations v JOIN contacts c ON c.id=v.contact_id
      LEFT JOIN users u ON u.id=v.assigned_to WHERE ${where.join(' AND ')} ORDER BY v.last_message_at DESC LIMIT 200`, params)).rows;
    res.json({ items: rows.map((x) => ({ ...x, name: fullName(x) })) });
  }));

  r.get('/conversations/:id', h(async (req, res) => {
    const v = found(await one(`SELECT v.*, c.first_name, c.last_name, c.email, c.phone, c.dnd, c.tags FROM conversations v JOIN contacts c ON c.id=v.contact_id WHERE v.id=$1 AND v.location_id=$2`, [idParam(req), loc(req)]), 'Conversation');
    const messages = (await query('SELECT m.*, u.name AS user_name FROM messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.conversation_id=$1 ORDER BY m.created_at, m.id', [v.id])).rows;
    await query('UPDATE conversations SET unread_count=0 WHERE id=$1', [v.id]);
    res.json({ conversation: { ...v, name: fullName(v) }, messages });
  }));

  /** Opens (or creates) the conversation for a contact. */
  r.post('/conversations/for-contact', h(async (req, res) => {
    const { contactId } = z.object({ contactId: z.number().int() }).parse(req.body);
    found(await one('SELECT id FROM contacts WHERE id=$1 AND location_id=$2', [contactId, loc(req)]), 'Contact');
    const v = (await query(`INSERT INTO conversations(location_id, contact_id) VALUES ($1,$2) ON CONFLICT (location_id, contact_id) DO UPDATE SET archived=false RETURNING id`, [loc(req), contactId])).rows[0];
    res.json({ id: v.id });
  }));

  r.post('/conversations/:id/messages', h(async (req, res) => {
    const v = found(await one('SELECT * FROM conversations WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Conversation');
    const b = z.object({ channel: z.enum(CHANNELS), body: str(10000).min(1, 'Write a message first.'), subject: optStr(300) }).parse(req.body);
    if (b.channel === 'email' && !b.subject) b.subject = 'Message from us';
    const m = await sendMessage({ locationId: loc(req), contactId: v.contact_id, channel: b.channel, body: b.body, subject: b.subject, userId: uid(req) });
    res.status(201).json(m);
  }));

  /** Records an inbound message by hand (or from a provider without a webhook). */
  r.post('/conversations/:id/inbound', h(async (req, res) => {
    const v = found(await one('SELECT * FROM conversations WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Conversation');
    const b = z.object({ channel: z.enum(CHANNELS), body: str(10000).min(1) }).parse(req.body);
    const { msg } = await receiveMessage(loc(req), v.contact_id, b.channel, b.body);
    await stopOnReply(loc(req), v.contact_id);
    await emit(loc(req), 'inbound_message', v.contact_id, { channel: b.channel });
    res.status(201).json(msg);
  }));

  r.post('/conversations/:id/call', h(async (req, res) => {
    const v = found(await one('SELECT * FROM conversations WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Conversation');
    const b = z.object({ direction: z.enum(['inbound', 'outbound']).default('outbound'), status: z.enum(['answered', 'missed', 'voicemail']).default('answered'), seconds: z.number().int().min(0).default(0), notes: str(2000).default('') }).parse(req.body);
    const m = (await query(`INSERT INTO messages(location_id, conversation_id, contact_id, direction, channel, body, status, call_seconds, user_id)
      VALUES ($1,$2,$3,$4,'call',$5,$6,$7,$8) RETURNING *`, [loc(req), v.id, v.contact_id, b.direction, b.notes || `Call ${b.status}`, b.status, b.seconds, uid(req)])).rows[0];
    await query('UPDATE conversations SET last_channel=$2, last_preview=$3, last_message_at=now() WHERE id=$1', [v.id, 'call', `Call ${b.status}`]);
    await logActivity(loc(req), v.contact_id, 'call', `${b.direction === 'inbound' ? 'Inbound' : 'Outbound'} call ${b.status}`, { seconds: b.seconds }, uid(req));
    res.status(201).json(m);
  }));

  r.patch('/conversations/:id', h(async (req, res) => {
    const b = z.object({ starred: z.boolean().optional(), archived: z.boolean().optional(), assigned_to: z.number().int().nullish(), unread: z.boolean().optional(), ai_paused: z.boolean().optional() }).parse(req.body);
    const v = found((await query(`UPDATE conversations SET starred=COALESCE($3,starred), archived=COALESCE($4,archived),
        assigned_to=CASE WHEN $5::boolean THEN $6::bigint ELSE assigned_to END, unread_count=CASE WHEN $7::boolean IS NULL THEN unread_count WHEN $7 THEN GREATEST(unread_count,1) ELSE 0 END,
        ai_paused=COALESCE($8, ai_paused) WHERE id=$1 AND location_id=$2 RETURNING *`,
      [idParam(req), loc(req), b.starred ?? null, b.archived ?? null, b.assigned_to !== undefined, b.assigned_to ?? null, b.unread ?? null, b.ai_paused ?? null])).rows[0]);
    res.json(v);
  }));

  /** Conversation AI: suggests a reply from the knowledge base and the thread. */
  r.post('/conversations/:id/suggest', h(async (req, res) => {
    const v = found(await one(`SELECT v.*, c.first_name FROM conversations v JOIN contacts c ON c.id=v.contact_id WHERE v.id=$1 AND v.location_id=$2`, [idParam(req), loc(req)]), 'Conversation');
    const msgs = (await query(`SELECT direction, body FROM messages WHERE conversation_id=$1 AND direction<>'internal' ORDER BY id DESC LIMIT 12`, [v.id])).rows.reverse();
    const agent = await one(`SELECT * FROM ai_agents WHERE location_id=$1 AND kind='conversation' AND active ORDER BY id LIMIT 1`, [loc(req)]);
    const l = await one('SELECT name FROM locations WHERE id=$1', [loc(req)]);
    const kb = await knowledge(loc(req));
    const out = await generate(loc(req), {
      system: `You reply to customers of ${l.name} by text message. ${agent?.instructions ?? ''}\nGoal: ${agent?.goal || 'answer the question and offer the next step'}.\nOnly state facts found in the knowledge base below; if it does not say, offer to check with the team. Keep it under 60 words, friendly, no emoji.\n\nKnowledge base:\n${kb || '(empty)'}`,
      prompt: msgs.map((m) => `${m.direction === 'inbound' ? 'Customer' : 'Us'}: ${m.body}`).join('\n') + '\nWrite our next reply.',
      fallback: () => `Hi ${v.first_name || 'there'}, thanks for your message! Someone from ${l.name} will get back to you shortly.`,
    });
    res.json(out);
  }));

  r.get('/conversations-analytics', h(async (req, res) => {
    const L = loc(req);
    const byChannel = (await query(`SELECT channel, direction, count(*)::int AS n FROM messages WHERE location_id=$1 AND created_at > now() - interval '30 days' GROUP BY 1,2 ORDER BY 1`, [L])).rows;
    const response = await one(`SELECT avg(EXTRACT(EPOCH FROM (o.created_at - i.created_at)))::int AS seconds FROM messages i
      JOIN LATERAL (SELECT created_at FROM messages o WHERE o.conversation_id=i.conversation_id AND o.direction='outbound' AND o.created_at > i.created_at ORDER BY o.created_at LIMIT 1) o ON true
      WHERE i.location_id=$1 AND i.direction='inbound' AND i.created_at > now() - interval '30 days'`, [L]);
    const open = await one(`SELECT count(*)::int AS unread FROM conversations WHERE location_id=$1 AND unread_count>0 AND NOT archived`, [L]);
    res.json({ byChannel, avgResponseSeconds: response?.seconds ?? null, unread: open.unread });
  }));

  // Manual actions queued by workflows (calls / texts a person must do)
  r.get('/manual-actions', h(async (req, res) => {
    const rows = (await query(`SELECT a.*, c.first_name, c.last_name, c.phone, c.email, w.name AS workflow_name FROM manual_actions a JOIN contacts c ON c.id=a.contact_id
      LEFT JOIN workflows w ON w.id=a.workflow_id WHERE a.location_id=$1 AND a.status=$2 ORDER BY a.id`, [loc(req), req.query.status === 'done' ? 'done' : 'pending'])).rows;
    res.json({ items: rows });
  }));
  r.post('/manual-actions/:id', h(async (req, res) => {
    const { status } = z.object({ status: z.enum(['done', 'skipped']) }).parse(req.body);
    const a = found((await query(`UPDATE manual_actions SET status=$3, done_at=now() WHERE id=$1 AND location_id=$2 RETURNING *`, [idParam(req), loc(req), status])).rows[0]);
    await logActivity(loc(req), a.contact_id, 'manual_action', `Manual ${a.kind} ${status}`, {}, uid(req));
    res.json(a);
  }));

  r.use(crud('/templates', 'templates', { kind: z.enum(['sms', 'email', 'whatsapp', 'snippet']), name: str(120).min(1), subject: optStr(300), body: str(20000).default('') }, { search: ['name', 'body'], order: 'kind, name' }));
  r.use(crud('/trigger-links', 'trigger_links', { name: str(120).min(1), url: z.string().trim().regex(/^https?:\/\//, 'The link should start with https://') }, {
    onCreate: (d) => ({ slug: uniqueSlug(String(d.name)) }),
  }));
  r.get('/trigger-links-base', (_req, res) => res.json({ base: `${publicOrigin()}/p/l/` }));

  return r;
}

export function assertChannel(c: string) {
  if (!(CHANNELS as readonly string[]).includes(c)) throw new HttpError(400, 'Unknown channel');
}
