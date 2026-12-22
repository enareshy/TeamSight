import { Router } from 'express';
import { z } from 'zod';
import { one, query } from '../db.js';
import { audit, gate } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError, publicOrigin, token } from '../util.js';
import { sendMessage } from '../messaging.js';
import { filterSql } from './contacts.js';
import { generate } from '../ai.js';
import { crud, optStr, str } from '../crud.js';

export const audienceSchema = z.object({ all: z.boolean().default(false), tags: z.array(z.string()).default([]), smart_list_id: z.number().int().nullish() });

export async function audienceIds(locationId: number, a: z.infer<typeof audienceSchema>, channel: 'email' | 'sms' = 'email') {
  const params: unknown[] = [locationId];
  const where = ['c.location_id=$1', 'c.deleted_at IS NULL', 'NOT c.dnd', channel === 'email' ? 'c.email IS NOT NULL' : 'c.phone IS NOT NULL'];
  if (!a.all) {
    if (a.tags.length) { params.push(a.tags); where.push(`c.tags && $${params.length}::text[]`); }
    if (a.smart_list_id) {
      const sl = await one('SELECT filters FROM smart_lists WHERE id=$1 AND location_id=$2', [a.smart_list_id, locationId]);
      if (sl) where.push(...filterSql(sl.filters, params));
    }
    if (!a.tags.length && !a.smart_list_id) return [];
  }
  return (await query(`SELECT c.id FROM contacts c WHERE ${where.join(' AND ')}`, params)).rows.map((r) => r.id as number);
}

export async function sendCampaign(campaignId: number) {
  const c = await one('SELECT * FROM email_campaigns WHERE id=$1', [campaignId]);
  if (!c || c.status === 'sent') return 0;
  await query(`UPDATE email_campaigns SET status='sending' WHERE id=$1`, [c.id]);
  const ids = await audienceIds(c.location_id, audienceSchema.parse(c.audience));
  for (const id of ids) {
    await sendMessage({ locationId: c.location_id, contactId: id, channel: 'email', subject: c.subject, body: `${c.body}\n\n—\nTo stop these emails, reply "unsubscribe".`, source: `campaign:${c.id}` }).catch(() => {});
  }
  await query(`UPDATE email_campaigns SET status='sent', sent_at=now(), recipients=$2 WHERE id=$1`, [c.id, ids.length]);
  return ids.length;
}

export async function runScheduledMarketing() {
  const camps = (await query(`SELECT id FROM email_campaigns WHERE status='scheduled' AND scheduled_at <= now()`)).rows;
  for (const c of camps) await sendCampaign(c.id);
  const posts = (await query(`UPDATE social_posts SET status='published', published_at=now() WHERE status='scheduled' AND scheduled_at <= now() RETURNING id, location_id, platforms`)).rows;
  for (const p of posts) {
    await query('INSERT INTO outbound_log(location_id, channel, recipient, body, provider) VALUES ($1,$2,$3,$4,$5)', [p.location_id, 'social', p.platforms.join(','), `post ${p.id}`, process.env.MESSAGING_PROVIDER ?? 'log']);
  }
  return camps.length + posts.length;
}

export function marketingRouter() {
  const r = Router();
  r.use(['/campaigns', '/social-posts', '/affiliates', '/affiliate-referrals', '/brand-boards', '/content-ai'], gate('marketing'));

  r.use(crud('/campaigns', 'email_campaigns', {
    name: str(160).min(1), subject: str(300).default(''), preheader: str(300).default(''), body: str(200000).default(''), audience: audienceSchema.default({}),
  }, { json: ['audience'], search: ['name', 'subject'] }));

  r.get('/campaigns/:id/audience', h(async (req, res) => {
    const c = found(await one('SELECT audience FROM email_campaigns WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Campaign');
    res.json({ count: (await audienceIds(loc(req), audienceSchema.parse(c.audience))).length });
  }));
  r.post('/campaigns/:id/test', h(async (req, res) => {
    const c = found(await one('SELECT * FROM email_campaigns WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Campaign');
    const me = await one('SELECT email FROM users WHERE id=$1', [uid(req)]);
    await query('INSERT INTO outbound_log(location_id, channel, recipient, subject, body, provider) VALUES ($1,$2,$3,$4,$5,$6)', [loc(req), 'email', me.email, `[Test] ${c.subject}`, c.body, process.env.MESSAGING_PROVIDER ?? 'log']);
    res.json({ ok: true, to: me.email });
  }));
  r.post('/campaigns/:id/send', h(async (req, res) => {
    const c = found(await one('SELECT * FROM email_campaigns WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Campaign');
    if (c.status === 'sent') throw new HttpError(409, 'This campaign was already sent.');
    if (!c.subject || !c.body) throw new HttpError(400, 'Add a subject and a message first.');
    const b = z.object({ scheduled_at: z.string().nullish() }).parse(req.body ?? {});
    if (b.scheduled_at) {
      await query(`UPDATE email_campaigns SET status='scheduled', scheduled_at=$2 WHERE id=$1`, [c.id, b.scheduled_at]);
      return res.json({ scheduled: true });
    }
    const n = await sendCampaign(c.id);
    await audit(req, 'sent', 'campaign', c.id, { recipients: n });
    res.json({ sent: n });
  }));

  r.use(crud('/social-posts', 'social_posts', {
    content: str(5000).min(1), media_url: optStr(1000), platforms: z.array(z.enum(['facebook', 'instagram', 'linkedin', 'x', 'tiktok', 'youtube', 'pinterest', 'threads', 'bluesky', 'gbp'])).min(1, 'Pick at least one account.'),
    status: z.enum(['draft', 'scheduled', 'published']).default('draft'), scheduled_at: z.string().nullish().transform((v) => v || null),
  }, { order: 'COALESCE(scheduled_at, created_at) DESC' }));

  r.use(crud('/affiliates', 'affiliates', {
    name: str(120).min(1), email: optStr(200), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,30}$/), commission_percent: z.number().min(0).max(100).default(10), active: z.boolean().default(true),
  }, { order: 'name' }));
  r.get('/affiliate-referrals', h(async (req, res) => {
    res.json({ items: (await query(`SELECT r.*, a.name AS affiliate, c.first_name, c.last_name FROM affiliate_referrals r JOIN affiliates a ON a.id=r.affiliate_id LEFT JOIN contacts c ON c.id=r.contact_id WHERE r.location_id=$1 ORDER BY r.id DESC`, [loc(req)])).rows,
      linkBase: `${publicOrigin()}/p/ref/` });
  }));
  r.patch('/affiliate-referrals/:id', h(async (req, res) => {
    const { status } = z.object({ status: z.enum(['pending', 'approved', 'paid']) }).parse(req.body);
    res.json(found((await query('UPDATE affiliate_referrals SET status=$3 WHERE id=$1 AND location_id=$2 RETURNING *', [idParam(req), loc(req), status])).rows[0]));
  }));

  r.use(crud('/brand-boards', 'brand_boards', { name: str(120).min(1), colors: z.array(z.string()).default([]), fonts: z.array(z.string()).default([]), logo_urls: z.array(z.string()).default([]), notes: str(4000).default('') }));

  /** Content AI: drafts a post, an email or ad copy from a short brief. */
  r.post('/content-ai', h(async (req, res) => {
    const b = z.object({ kind: z.enum(['social_post', 'email', 'ad', 'blog', 'sms']), brief: str(2000).min(3), tone: str(40).default('friendly') }).parse(req.body);
    const l = await one('SELECT name, city FROM locations WHERE id=$1', [loc(req)]);
    const out = await generate(loc(req), {
      system: `You write marketing copy for ${l.name}${l.city ? ` in ${l.city}` : ''}. Tone: ${b.tone}. Do not invent prices, dates, discounts or claims that are not in the brief.`,
      prompt: `Write a ${b.kind.replace('_', ' ')} about: ${b.brief}`,
      fallback: () => b.kind === 'email'
        ? `Subject: News from ${l.name}\n\nHi {{contact.first_name}},\n\n${b.brief}\n\nReply to this email if you have any questions.\n\n${l.name}`
        : `${b.brief}\n\n— ${l.name}`,
    });
    res.json(out);
  }));

  return r;
}

export const newRefCode = () => token(4).toUpperCase();
