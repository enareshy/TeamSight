/** Memberships, reputation, AI agents, reporting, dashboard and launchpad. */
import { Router } from 'express';
import { z } from 'zod';
import { one, query } from '../db.js';
import { gate } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError, publicOrigin, token } from '../util.js';
import { sendMessage } from '../messaging.js';
import { emit } from '../automation.js';
import { aiConfigured, DEFAULT_MODEL, generate } from '../ai.js';
import { logActivity } from '../contacts-lib.js';
import { crud, optStr, str } from '../crud.js';

function range(req: { query: Record<string, unknown> }) {
  const days = Math.min(730, Math.max(1, Number(req.query.days ?? 30)));
  return { days };
}

export function growthRouter() {
  const r = Router();
  r.use(['/courses', '/lessons', '/course-access', '/communities', '/community-posts', '/portal'], gate('memberships'));
  r.use(['/reviews', '/review-requests', '/reputation'], gate('reputation'));
  r.use(['/ai-agents', '/kb', '/ai-status'], gate('ai'));
  r.use('/reports', gate('reporting'));

  // ---- Courses -----------------------------------------------------------------------------
  r.use(crud('/courses', 'courses', { title: str(200).min(1), description: str(10000).default(''), cover_url: optStr(1000), published: z.boolean().default(false), price: z.number().min(0).default(0), certificate: z.boolean().default(false) }));
  r.get('/courses/:id/lessons', h(async (req, res) => {
    found(await one('SELECT id FROM courses WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Course');
    res.json({ items: (await query('SELECT * FROM course_lessons WHERE course_id=$1 ORDER BY position, id', [idParam(req)])).rows });
  }));
  const lessonBody = z.object({ module: str(120).default('Module 1'), title: str(200).min(1), body: str(100000).default(''), video_url: optStr(1000), position: z.number().int().default(0) });
  r.post('/courses/:id/lessons', h(async (req, res) => {
    found(await one('SELECT id FROM courses WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Course');
    const b = lessonBody.parse(req.body);
    res.status(201).json((await query('INSERT INTO course_lessons(course_id, module, title, body, video_url, position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [idParam(req), b.module, b.title, b.body, b.video_url, b.position])).rows[0]);
  }));
  r.put('/lessons/:id', h(async (req, res) => {
    const b = lessonBody.parse(req.body);
    res.json(found((await query(`UPDATE course_lessons l SET module=$3, title=$4, body=$5, video_url=$6, position=$7 FROM courses c WHERE l.id=$1 AND c.id=l.course_id AND c.location_id=$2 RETURNING l.*`,
      [idParam(req), loc(req), b.module, b.title, b.body, b.video_url, b.position])).rows[0], 'Lesson'));
  }));
  r.delete('/lessons/:id', h(async (req, res) => {
    await query('DELETE FROM course_lessons l USING courses c WHERE l.id=$1 AND c.id=l.course_id AND c.location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));
  r.get('/courses/:id/members', h(async (req, res) => {
    const rows = (await query(`SELECT a.*, c.first_name, c.last_name, c.email,
        (SELECT count(*)::int FROM lesson_progress p WHERE p.access_id=a.id) AS done, (SELECT count(*)::int FROM course_lessons l WHERE l.course_id=a.course_id) AS total
      FROM course_access a JOIN contacts c ON c.id=a.contact_id WHERE a.course_id=$1 AND a.location_id=$2 ORDER BY a.id DESC`, [idParam(req), loc(req)])).rows;
    res.json({ items: rows.map((x) => ({ ...x, link: `${publicOrigin()}/p/learn/${x.token}` })) });
  }));
  r.post('/courses/:id/members', h(async (req, res) => {
    const { contactId, notify } = z.object({ contactId: z.number().int(), notify: z.boolean().default(true) }).parse(req.body);
    const course = found(await one('SELECT * FROM courses WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Course');
    found(await one('SELECT id FROM contacts WHERE id=$1 AND location_id=$2', [contactId, loc(req)]), 'Contact');
    const a = (await query(`INSERT INTO course_access(location_id, course_id, contact_id, token) VALUES ($1,$2,$3,$4) ON CONFLICT (course_id, contact_id) DO UPDATE SET granted_at=course_access.granted_at RETURNING *`,
      [loc(req), course.id, contactId, token(12)])).rows[0];
    if (notify) await sendMessage({ locationId: loc(req), contactId, channel: 'email', subject: `Your access to ${course.title}`, body: `Hi {{contact.first_name}},\n\nYou now have access to "${course.title}": ${publicOrigin()}/p/learn/${a.token}\n\n{{location.name}}`, userId: uid(req), source: 'memberships' });
    await logActivity(loc(req), contactId, 'course', `Given access to "${course.title}"`, {}, uid(req));
    await emit(loc(req), 'course_enrolled', contactId, { course_id: course.id });
    res.status(201).json(a);
  }));
  r.delete('/course-access/:id', h(async (req, res) => {
    await query('DELETE FROM course_access WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  // ---- Communities ------------------------------------------------------------------------
  r.use(crud('/communities', 'communities', { name: str(120).min(1), description: str(4000).default(''), channels: z.array(z.string().trim().min(1)).default(['general']) }));
  r.get('/communities/:id/posts', h(async (req, res) => {
    found(await one('SELECT id FROM communities WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Community');
    res.json({ items: (await query('SELECT * FROM community_posts WHERE community_id=$1 ORDER BY pinned DESC, id DESC LIMIT 300', [idParam(req)])).rows });
  }));
  r.post('/communities/:id/posts', h(async (req, res) => {
    found(await one('SELECT id FROM communities WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Community');
    const b = z.object({ body: str(10000).min(1), channel: str(60).default('general'), parent_id: z.number().int().nullish() }).parse(req.body);
    const me = await one('SELECT name FROM users WHERE id=$1', [uid(req)]);
    res.status(201).json((await query('INSERT INTO community_posts(community_id, channel, parent_id, author_name, user_id, body) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [idParam(req), b.channel, b.parent_id ?? null, me.name || 'Team', uid(req), b.body])).rows[0]);
  }));
  r.patch('/community-posts/:id', h(async (req, res) => {
    const b = z.object({ pinned: z.boolean().optional(), like: z.boolean().optional() }).parse(req.body);
    res.json(found((await query(`UPDATE community_posts p SET pinned=COALESCE($3,pinned), likes=likes + CASE WHEN $4::boolean THEN 1 ELSE 0 END FROM communities c
      WHERE p.id=$1 AND c.id=p.community_id AND c.location_id=$2 RETURNING p.*`, [idParam(req), loc(req), b.pinned ?? null, !!b.like])).rows[0], 'Post'));
  }));
  r.delete('/community-posts/:id', h(async (req, res) => {
    await query('DELETE FROM community_posts p USING communities c WHERE p.id=$1 AND c.id=p.community_id AND c.location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  /** Client portal: who has access to anything, with their personal links. */
  r.get('/portal', h(async (req, res) => {
    const members = (await query(`SELECT c.id, c.first_name, c.last_name, c.email, count(a.id)::int AS courses, max(a.granted_at) AS since
      FROM course_access a JOIN contacts c ON c.id=a.contact_id WHERE a.location_id=$1 GROUP BY c.id ORDER BY since DESC`, [loc(req)])).rows;
    res.json({ members, invited: members.length });
  }));

  // ---- Reputation ----------------------------------------------------------------------------
  r.use(crud('/reviews', 'reviews', {
    platform: z.enum(['google', 'facebook', 'internal', 'other']).default('internal'), reviewer: str(120).min(1), rating: z.number().int().min(1).max(5), body: str(5000).default(''),
    contact_id: z.number().int().nullish(), show_in_widget: z.boolean().default(true), review_at: z.string().optional(),
  }, { order: 'review_at DESC', afterCreate: async (row, L) => { if (row.contact_id) await emit(L, 'review_received', row.contact_id, { rating: row.rating }); } }));
  r.post('/reviews/:id/reply', h(async (req, res) => {
    const { reply } = z.object({ reply: str(4000).min(1) }).parse(req.body);
    res.json(found((await query('UPDATE reviews SET reply=$3, replied_at=now() WHERE id=$1 AND location_id=$2 RETURNING *', [idParam(req), loc(req), reply])).rows[0], 'Review'));
  }));
  r.post('/reviews/:id/suggest-reply', h(async (req, res) => {
    const rv = found(await one('SELECT * FROM reviews WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Review');
    const l = await one('SELECT name FROM locations WHERE id=$1', [loc(req)]);
    res.json(await generate(loc(req), {
      system: `You reply to customer reviews for ${l.name}. Be warm, specific to what they wrote, 2-3 sentences, no emoji, never offer refunds or discounts.`,
      prompt: `${rv.rating}-star review from ${rv.reviewer}: "${rv.body}". Write the reply.`,
      fallback: () => rv.rating >= 4 ? `Thank you so much, ${rv.reviewer}! We're glad you had a good experience and look forward to seeing you again.` : `Thank you for the honest feedback, ${rv.reviewer}. We're sorry it fell short and would like to make it right. Please reach out to us directly.`,
    }));
  }));
  r.get('/review-requests', h(async (req, res) => {
    res.json({ items: (await query(`SELECT r.*, c.first_name, c.last_name FROM review_requests r JOIN contacts c ON c.id=r.contact_id WHERE r.location_id=$1 ORDER BY r.id DESC LIMIT 500`, [loc(req)])).rows });
  }));
  r.post('/review-requests', h(async (req, res) => {
    const b = z.object({ contactIds: z.array(z.number().int()).min(1).max(500), channel: z.enum(['sms', 'email', 'whatsapp']).default('sms'), body: str(1000).optional() }).parse(req.body);
    let sent = 0;
    for (const cid of b.contactIds) {
      if (!(await one('SELECT 1 FROM contacts WHERE id=$1 AND location_id=$2', [cid, loc(req)]))) continue;
      const t = token(12);
      await query('INSERT INTO review_requests(location_id, contact_id, channel, token) VALUES ($1,$2,$3,$4)', [loc(req), cid, b.channel, t]);
      await sendMessage({ locationId: loc(req), contactId: cid, channel: b.channel, subject: 'How did we do?', userId: uid(req), source: 'reputation',
        body: `${b.body ?? 'Hi {{contact.first_name}}, thank you for choosing {{location.name}}! Would you take a moment to leave us a review?'} ${publicOrigin()}/p/review/${t}` });
      sent++;
    }
    res.json({ sent });
  }));
  r.get('/reputation/overview', h(async (req, res) => {
    const L = loc(req);
    const stats = await one(`SELECT count(*)::int AS reviews, COALESCE(round(avg(rating)::numeric,2),0)::float AS average, count(*) FILTER (WHERE reply IS NULL)::int AS unanswered FROM reviews WHERE location_id=$1`, [L]);
    const dist = (await query('SELECT rating, count(*)::int AS n FROM reviews WHERE location_id=$1 GROUP BY rating ORDER BY rating DESC', [L])).rows;
    const reqs = await one(`SELECT count(*)::int AS sent, count(clicked_at)::int AS clicked FROM review_requests WHERE location_id=$1`, [L]);
    const l = await one('SELECT public_id, google_review_url FROM locations WHERE id=$1', [L]);
    res.json({ ...stats, distribution: dist, requests: reqs, googleReviewUrl: l.google_review_url,
      widget: `<iframe src="${publicOrigin()}/p/reviews/${l.public_id}" style="width:100%;min-height:420px;border:0"></iframe>` });
  }));

  // ---- AI agents and knowledge base ----------------------------------------------------------
  r.use(crud('/ai-agents', 'ai_agents', {
    name: str(120).min(1), kind: z.enum(['conversation', 'voice', 'content']).default('conversation'), mode: z.enum(['off', 'suggest', 'auto']).default('suggest'),
    channels: z.array(z.string()).default(['sms', 'live_chat']), instructions: str(10000).default(''), goal: str(1000).default(''), calendar_id: z.number().int().nullish(), active: z.boolean().default(true),
  }));
  r.use(crud('/kb', 'kb_entries', { title: str(200).min(1), body: str(50000).min(1) }, { search: ['title', 'body'] }));
  r.get('/ai-status', h(async (req, res) => {
    const row = await one(`SELECT settings FROM integrations WHERE location_id=$1 AND kind='ai'`, [loc(req)]);
    res.json({ configured: await aiConfigured(loc(req)), model: row?.settings?.model || DEFAULT_MODEL, calls: Number(row?.settings?.calls ?? 0) });
  }));

  // ---- Reporting ---------------------------------------------------------------------------------
  r.get('/reports/attribution', h(async (req, res) => {
    const { days } = range(req);
    const rows = (await query(`SELECT COALESCE(NULLIF(c.source,''),'unknown') AS source, count(DISTINCT c.id)::int AS leads,
        count(DISTINCT o.id) FILTER (WHERE o.status='won')::int AS won, COALESCE(sum(o.value) FILTER (WHERE o.status='won'),0)::float AS revenue,
        count(DISTINCT a.id)::int AS appointments
      FROM contacts c LEFT JOIN opportunities o ON o.contact_id=c.id LEFT JOIN appointments a ON a.contact_id=c.id
      WHERE c.location_id=$1 AND c.deleted_at IS NULL AND c.created_at > now() - ($2 || ' days')::interval GROUP BY 1 ORDER BY leads DESC`, [loc(req), String(days)])).rows;
    res.json({ items: rows });
  }));
  r.get('/reports/appointments', h(async (req, res) => {
    const { days } = range(req);
    const byStatus = (await query(`SELECT status, count(*)::int AS n FROM appointments WHERE location_id=$1 AND start_at > now() - ($2 || ' days')::interval GROUP BY status`, [loc(req), String(days)])).rows;
    const byCalendar = (await query(`SELECT k.name, count(a.id)::int AS n, count(a.id) FILTER (WHERE a.status='showed')::int AS showed FROM appointments a JOIN calendars k ON k.id=a.calendar_id
      WHERE a.location_id=$1 AND a.start_at > now() - ($2 || ' days')::interval GROUP BY k.name ORDER BY n DESC`, [loc(req), String(days)])).rows;
    res.json({ byStatus, byCalendar });
  }));
  r.get('/reports/calls', h(async (req, res) => {
    const { days } = range(req);
    const rows = (await query(`SELECT direction, status, count(*)::int AS n, COALESCE(sum(call_seconds),0)::int AS seconds FROM messages WHERE location_id=$1 AND channel='call' AND created_at > now() - ($2 || ' days')::interval GROUP BY 1,2`, [loc(req), String(days)])).rows;
    res.json({ items: rows });
  }));
  r.get('/reports/agents', h(async (req, res) => {
    const { days } = range(req);
    const rows = (await query(`SELECT u.id, u.name,
        (SELECT count(*) FROM messages m WHERE m.user_id=u.id AND m.location_id=$1 AND m.direction='outbound' AND m.created_at > now() - ($2 || ' days')::interval)::int AS messages,
        (SELECT count(*) FROM messages m WHERE m.user_id=u.id AND m.location_id=$1 AND m.channel='call' AND m.created_at > now() - ($2 || ' days')::interval)::int AS calls,
        (SELECT count(*) FROM opportunities o WHERE o.assigned_to=u.id AND o.location_id=$1 AND o.status='won' AND o.updated_at > now() - ($2 || ' days')::interval)::int AS won,
        (SELECT COALESCE(sum(value),0) FROM opportunities o WHERE o.assigned_to=u.id AND o.location_id=$1 AND o.status='won' AND o.updated_at > now() - ($2 || ' days')::interval)::float AS won_value,
        (SELECT count(*) FROM tasks t WHERE t.assigned_to=u.id AND t.location_id=$1 AND t.done_at > now() - ($2 || ' days')::interval)::int AS tasks_done,
        (SELECT count(*) FROM appointments a WHERE a.assigned_to=u.id AND a.location_id=$1 AND a.start_at > now() - ($2 || ' days')::interval)::int AS appointments
      FROM location_users lu JOIN users u ON u.id=lu.user_id WHERE lu.location_id=$1 ORDER BY u.name`, [loc(req), String(days)])).rows;
    res.json({ items: rows });
  }));
  r.get('/reports/revenue', h(async (req, res) => {
    const rows = (await query(`SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month, COALESCE(sum(amount) FILTER (WHERE status='succeeded'),0)::float AS collected, count(*)::int AS payments
      FROM transactions WHERE location_id=$1 AND created_at > now() - interval '12 months' GROUP BY 1 ORDER BY 1`, [loc(req)])).rows;
    res.json({ items: rows });
  }));

  // ---- Dashboard (any signed-in person with the Dashboard area) ----------------------------------
  r.get('/dashboard', gate('dashboard'), h(async (req, res) => {
    const L = loc(req); const { days } = range(req); const d = String(days);
    const pipeline = req.query.pipeline ? Number(req.query.pipeline) : null;
    const pf = pipeline ? 'AND o.pipeline_id = $3' : '';
    const params = pipeline ? [L, d, pipeline] : [L, d];
    const [status, stages, contacts, tasks, appts, conv, money, sources] = await Promise.all([
      query(`SELECT status, count(*)::int AS n, COALESCE(sum(value),0)::float AS value FROM opportunities o WHERE location_id=$1 AND updated_at > now() - ($2 || ' days')::interval ${pf} GROUP BY status`, params),
      query(`SELECT s.name, s.position, p.name AS pipeline, count(o.id)::int AS n, COALESCE(sum(o.value),0)::float AS value FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id
             LEFT JOIN opportunities o ON o.stage_id=s.id AND o.status='open' WHERE p.location_id=$1 ${pipeline ? 'AND p.id=$2' : ''} GROUP BY s.id, p.name ORDER BY p.name, s.position`, pipeline ? [L, pipeline] : [L]),
      one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE created_at > now() - ($2 || ' days')::interval)::int AS new FROM contacts WHERE location_id=$1 AND deleted_at IS NULL`, [L, d]),
      one(`SELECT count(*) FILTER (WHERE done_at IS NULL)::int AS open, count(*) FILTER (WHERE done_at IS NULL AND due_at < now())::int AS overdue FROM tasks WHERE location_id=$1 AND (assigned_to=$2 OR $3)`, [L, uid(req), req.session!.role === 'admin']),
      query(`SELECT a.id, a.title, a.start_at, a.status, c.first_name, c.last_name FROM appointments a LEFT JOIN contacts c ON c.id=a.contact_id WHERE a.location_id=$1 AND a.start_at > now() AND a.status <> 'cancelled' ORDER BY a.start_at LIMIT 5`, [L]),
      one(`SELECT count(*)::int AS unread FROM conversations WHERE location_id=$1 AND unread_count > 0 AND NOT archived`, [L]),
      one(`SELECT COALESCE(sum(amount) FILTER (WHERE status='succeeded' AND created_at > now() - ($2 || ' days')::interval),0)::float AS collected,
             (SELECT COALESCE(sum(total-amount_paid),0) FROM invoices WHERE location_id=$1 AND kind='invoice' AND status IN ('sent','viewed','partially_paid'))::float AS outstanding FROM transactions WHERE location_id=$1`, [L, d]),
      query(`SELECT COALESCE(NULLIF(source,''),'unknown') AS source, count(*)::int AS n FROM contacts WHERE location_id=$1 AND deleted_at IS NULL AND created_at > now() - ($2 || ' days')::interval GROUP BY 1 ORDER BY n DESC LIMIT 6`, [L, d]),
    ]);
    const s = Object.fromEntries(status.rows.map((x) => [x.status, x]));
    const won = s.won?.n ?? 0; const lost = s.lost?.n ?? 0;
    res.json({
      days, opportunityStatus: status.rows, stages: stages.rows, conversionRate: won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : 0, wonRevenue: s.won?.value ?? 0,
      contacts, tasks, upcoming: appts.rows, unreadConversations: conv.unread, money, sources: sources.rows,
    });
  }));

  /** Launchpad: setup steps worked out from the account's own data. */
  r.get('/launchpad', h(async (req, res) => {
    const L = loc(req);
    const ints = new Set((await query('SELECT kind FROM integrations WHERE location_id=$1', [L])).rows.map((x) => x.kind));
    const l = await one('SELECT settings, google_review_url, logo_url FROM locations WHERE id=$1', [L]);
    const count = async (sql: string) => (await one(sql, [L])).n as number;
    const steps = [
      { key: 'profile', label: 'Complete your business profile', done: !!l.logo_url || !!l.google_review_url, path: '/settings/business' },
      { key: 'team', label: 'Add your team', done: (await count('SELECT count(*)::int AS n FROM location_users WHERE location_id=$1')) > 1, path: '/settings/team' },
      { key: 'contacts', label: 'Import or add contacts', done: (await count('SELECT count(*)::int AS n FROM contacts WHERE location_id=$1')) > 0, path: '/contacts' },
      { key: 'calendar', label: 'Create a booking calendar', done: (await count('SELECT count(*)::int AS n FROM calendars WHERE location_id=$1')) > 0, path: '/calendars' },
      { key: 'widget', label: 'Add the chat widget to your website', done: !!l.settings?.chat_widget, path: '/sites/chat-widget' },
      { key: 'whatsapp', label: 'Connect WhatsApp', done: ints.has('whatsapp'), path: '/settings/integrations' },
      { key: 'payments', label: 'Connect a payment gateway', done: ints.has('razorpay') || ints.has('stripe'), path: '/settings/integrations' },
      { key: 'google', label: 'Connect your Google Business Profile', done: ints.has('google'), path: '/settings/integrations' },
      { key: 'workflow', label: 'Publish your first workflow', done: (await count(`SELECT count(*)::int AS n FROM workflows WHERE location_id=$1 AND status='published'`)) > 0, path: '/automation' },
      { key: 'businessview', label: 'Connect BusinessView', done: ints.has('businessview'), path: '/settings/businessview' },
    ];
    res.json({ steps, done: steps.filter((s) => s.done).length });
  }));

  /** Search across contacts, opportunities, invoices and conversations (the top-bar search). */
  r.get('/search', h(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) return res.json({ items: [] });
    const p = [loc(req), `%${q}%`];
    const [c, o, i] = await Promise.all([
      query(`SELECT id, first_name, last_name, email, phone FROM contacts WHERE location_id=$1 AND deleted_at IS NULL AND (first_name || ' ' || last_name || ' ' || coalesce(email,'') || ' ' || coalesce(phone,'')) ILIKE $2 LIMIT 8`, p),
      query(`SELECT id, name FROM opportunities WHERE location_id=$1 AND name ILIKE $2 LIMIT 5`, p),
      query(`SELECT id, number, kind FROM invoices WHERE location_id=$1 AND (number ILIKE $2 OR title ILIKE $2) LIMIT 5`, p),
    ]);
    res.json({ items: [
      ...c.rows.map((x) => ({ kind: 'Contact', label: `${x.first_name} ${x.last_name}`.trim() || x.email || x.phone, path: `/contacts/${x.id}` })),
      ...o.rows.map((x) => ({ kind: 'Opportunity', label: x.name, path: `/opportunities?open=${x.id}` })),
      ...i.rows.map((x) => ({ kind: x.kind === 'invoice' ? 'Invoice' : 'Estimate', label: x.number, path: `/payments/${x.id}` })),
    ] });
  }));

  return r;
}

export const _unused = HttpError;
