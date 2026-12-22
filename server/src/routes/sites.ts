/** Funnels, websites, forms, surveys, blogs, QR codes, short links, chat widget and media storage. */
import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { one, query, withTransaction } from '../db.js';
import { audit, gate } from '../auth.js';
import { h, idParam, loc, found } from '../http.js';
import { HttpError, publicOrigin, slugify, token, uniqueSlug } from '../util.js';
import { crud, optStr, str } from '../crud.js';

export const BLOCK_TYPES = ['hero', 'text', 'image', 'video', 'features', 'testimonials', 'pricing', 'faq', 'cta', 'form', 'calendar', 'countdown', 'html', 'divider'] as const;
const blockSchema = z.object({ id: z.string().optional(), type: z.enum(BLOCK_TYPES), props: z.record(z.any()).default({}) });

export const FIELD_TYPES = ['first_name', 'last_name', 'full_name', 'email', 'phone', 'company', 'text', 'textarea', 'number', 'date', 'select', 'radio', 'checkbox', 'consent'] as const;
const fieldSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), label: str(200).min(1), type: z.enum(FIELD_TYPES), required: z.boolean().default(false),
  options: z.array(z.string()).default([]), placeholder: str(200).default(''), page: z.number().int().min(0).default(0), points: z.record(z.number()).default({}),
});

const starterBlocks = (name: string) => [
  { id: 'b1', type: 'hero', props: { heading: name, subheading: 'Tell visitors what you offer and why it matters.', button: 'Get started', buttonLink: '#form' } },
  { id: 'b2', type: 'features', props: { items: [{ title: 'Fast', text: 'Say what makes you quick.' }, { title: 'Trusted', text: 'Say why people trust you.' }, { title: 'Local', text: 'Say where you serve.' }] } },
  { id: 'b3', type: 'cta', props: { heading: 'Ready to talk?', button: 'Contact us', buttonLink: '#form' } },
];

export function sitesRouter() {
  const r = Router();
  r.use(['/sites', '/site-pages', '/forms', '/blog-posts', '/qr-codes', '/redirects', '/chat-widget'], gate('sites'));
  r.use('/media', gate('media'));

  r.get('/sites', h(async (req, res) => {
    const kind = req.query.kind === 'website' ? 'website' : 'funnel';
    const rows = (await query(`SELECT s.*, (SELECT count(*)::int FROM site_pages p WHERE p.site_id=s.id) AS pages, (SELECT COALESCE(sum(views),0)::int FROM site_pages p WHERE p.site_id=s.id) AS views
      FROM sites s WHERE location_id=$1 AND kind=$2 ORDER BY s.id DESC`, [loc(req), kind])).rows;
    res.json({ items: rows, base: `${publicOrigin()}/p/s/` });
  }));
  r.post('/sites', h(async (req, res) => {
    const b = z.object({ kind: z.enum(['funnel', 'website']).default('funnel'), name: str(160).min(1) }).parse(req.body);
    const s = await withTransaction(async (db) => {
      const s = (await db.query('INSERT INTO sites(location_id, kind, name, slug) VALUES ($1,$2,$3,$4) RETURNING *', [loc(req), b.kind, b.name, uniqueSlug(b.name)])).rows[0];
      const pages = b.kind === 'funnel' ? [['Opt-in', 'optin'], ['Thank you', 'thank-you']] : [['Home', 'home'], ['About', 'about'], ['Contact', 'contact']];
      for (const [i, [n, p]] of pages.entries())
        await db.query('INSERT INTO site_pages(site_id, name, path, position, blocks) VALUES ($1,$2,$3,$4,$5)', [s.id, n, p, i, JSON.stringify(i === 0 ? starterBlocks(b.name) : [{ id: 'b1', type: 'text', props: { text: `${n} page` } }])]);
      return s;
    });
    await audit(req, 'created', 'site', s.id);
    res.status(201).json(s);
  }));
  r.get('/sites/:id', h(async (req, res) => {
    const s = found(await one('SELECT * FROM sites WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Site');
    const pages = (await query('SELECT * FROM site_pages WHERE site_id=$1 ORDER BY position, id', [s.id])).rows;
    res.json({ ...s, pages, url: `${publicOrigin()}/p/s/${s.slug}` });
  }));
  r.patch('/sites/:id', h(async (req, res) => {
    const b = z.object({ name: str(160).optional(), published: z.boolean().optional(), domain: optStr(200), favicon_url: optStr(1000), head_code: str(20000).optional() }).parse(req.body);
    const s = found((await query(`UPDATE sites SET name=COALESCE($3,name), published=COALESCE($4,published), domain=CASE WHEN $5::boolean THEN $6 ELSE domain END,
        favicon_url=COALESCE($7,favicon_url), head_code=COALESCE($8,head_code) WHERE id=$1 AND location_id=$2 RETURNING *`,
      [idParam(req), loc(req), b.name ?? null, b.published ?? null, b.domain !== undefined, b.domain ?? null, b.favicon_url ?? null, b.head_code ?? null])).rows[0], 'Site');
    res.json(s);
  }));
  r.delete('/sites/:id', h(async (req, res) => {
    await query('DELETE FROM sites WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  async function pageFor(pageId: number, L: number) {
    return found(await one('SELECT p.* FROM site_pages p JOIN sites s ON s.id=p.site_id WHERE p.id=$1 AND s.location_id=$2', [pageId, L]), 'Page');
  }
  r.post('/sites/:id/pages', h(async (req, res) => {
    const s = found(await one('SELECT * FROM sites WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Site');
    const b = z.object({ name: str(120).min(1), path: z.string().optional() }).parse(req.body);
    const path = slugify(b.path || b.name);
    if (await one('SELECT 1 FROM site_pages WHERE site_id=$1 AND path=$2', [s.id, path])) throw new HttpError(409, 'A page with that address already exists.');
    const pos = (await one('SELECT COALESCE(max(position),-1)+1 AS n FROM site_pages WHERE site_id=$1', [s.id])).n;
    res.status(201).json((await query('INSERT INTO site_pages(site_id, name, path, position, blocks) VALUES ($1,$2,$3,$4,$5) RETURNING *', [s.id, b.name, path, pos, JSON.stringify([])])).rows[0]);
  }));
  r.put('/site-pages/:id', h(async (req, res) => {
    const p = await pageFor(idParam(req), loc(req));
    const b = z.object({ name: str(120).min(1), path: z.string().min(1), blocks: z.array(blockSchema), seo_title: str(200).default(''), seo_description: str(400).default(''), position: z.number().int().optional() }).parse(req.body);
    const path = slugify(b.path);
    if (await one('SELECT 1 FROM site_pages WHERE site_id=$1 AND path=$2 AND id<>$3', [p.site_id, path, p.id])) throw new HttpError(409, 'Another page already uses that address.');
    res.json((await query('UPDATE site_pages SET name=$2, path=$3, blocks=$4, seo_title=$5, seo_description=$6, position=COALESCE($7,position) WHERE id=$1 RETURNING *',
      [p.id, b.name, path, JSON.stringify(b.blocks), b.seo_title, b.seo_description, b.position ?? null])).rows[0]);
  }));
  r.delete('/site-pages/:id', h(async (req, res) => {
    const p = await pageFor(idParam(req), loc(req));
    await query('DELETE FROM site_pages WHERE id=$1', [p.id]);
    res.json({ ok: true });
  }));

  // ---- Forms, surveys and quizzes ------------------------------------------------------
  r.get('/forms', h(async (req, res) => {
    const kind = String(req.query.kind ?? 'form');
    const rows = (await query(`SELECT f.*, (SELECT count(*)::int FROM form_submissions s WHERE s.form_id=f.id) AS submissions FROM forms f WHERE location_id=$1 AND kind=$2 ORDER BY id DESC`, [loc(req), kind])).rows;
    res.json({ items: rows, base: `${publicOrigin()}/p/form/` });
  }));
  const formBody = z.object({
    kind: z.enum(['form', 'survey', 'quiz']).default('form'), name: str(160).min(1), fields: z.array(fieldSchema).default([]),
    settings: z.object({
      submit_text: str(60).default('Submit'), thank_you: str(1000).default('Thanks! We will be in touch soon.'), redirect_url: z.string().default(''),
      tags: z.array(z.string()).default([]), notify_team: z.boolean().default(true), color: str(20).default('#6d5efc'), heading: str(200).default(''),
    }).partial().default({}),
  });
  r.post('/forms', h(async (req, res) => {
    const b = formBody.parse(req.body);
    const fields = b.fields.length ? b.fields : [
      { key: 'full_name', label: 'Name', type: 'full_name', required: true, options: [], placeholder: '', page: 0, points: {} },
      { key: 'email', label: 'Email', type: 'email', required: true, options: [], placeholder: '', page: 0, points: {} },
      { key: 'phone', label: 'Phone', type: 'phone', required: false, options: [], placeholder: '', page: 0, points: {} },
      { key: 'message', label: 'How can we help?', type: 'textarea', required: false, options: [], placeholder: '', page: b.kind === 'form' ? 0 : 1, points: {} },
    ];
    res.status(201).json((await query('INSERT INTO forms(location_id, kind, name, public_id, fields, settings) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
      [loc(req), b.kind, b.name, token(9), JSON.stringify(fields), JSON.stringify(b.settings)])).rows[0]);
  }));
  r.get('/forms/:id', h(async (req, res) => {
    const f = found(await one('SELECT * FROM forms WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Form');
    res.json({ ...f, url: `${publicOrigin()}/p/form/${f.public_id}`, embed: `<iframe src="${publicOrigin()}/p/form/${f.public_id}?embed=1" style="width:100%;min-height:520px;border:0"></iframe>` });
  }));
  r.put('/forms/:id', h(async (req, res) => {
    const b = formBody.parse(req.body);
    const keys = b.fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length) throw new HttpError(400, 'Two fields share the same key.');
    res.json(found((await query('UPDATE forms SET name=$3, fields=$4, settings=$5 WHERE id=$1 AND location_id=$2 RETURNING *', [idParam(req), loc(req), b.name, JSON.stringify(b.fields), JSON.stringify(b.settings)])).rows[0], 'Form'));
  }));
  r.delete('/forms/:id', h(async (req, res) => {
    await query('DELETE FROM forms WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));
  r.get('/forms/:id/submissions', h(async (req, res) => {
    const rows = (await query(`SELECT s.*, c.first_name, c.last_name FROM form_submissions s LEFT JOIN contacts c ON c.id=s.contact_id WHERE s.form_id=$1 AND s.location_id=$2 ORDER BY s.id DESC LIMIT 500`, [idParam(req), loc(req)])).rows;
    res.json({ items: rows });
  }));

  // ---- Blog ---------------------------------------------------------------------------
  r.use(crud('/blog-posts', 'blog_posts', {
    title: str(200).min(1), slug: z.string().optional(), summary: str(1000).default(''), body: str(200000).default(''), cover_url: optStr(1000), author: str(120).default(''), category: str(80).default(''),
    status: z.enum(['draft', 'published']).default('draft'),
  }, { onCreate: (d) => ({ slug: slugify(String(d.slug || d.title)), published_at: d.status === 'published' ? new Date() : null }), search: ['title', 'category'] }));
  r.get('/blog-base', h(async (req, res) => {
    const l = await one('SELECT public_id FROM locations WHERE id=$1', [loc(req)]);
    res.json({ base: `${publicOrigin()}/p/blog/${l.public_id}` });
  }));

  // ---- QR codes and short links ----------------------------------------------------------
  r.use(crud('/qr-codes', 'qr_codes', { name: str(120).min(1), target_url: z.string().trim().regex(/^https?:\/\//, 'The link should start with https://') }, { onCreate: (d) => ({ slug: uniqueSlug(String(d.name)) }) }));
  r.get('/qr-codes/:id/image', h(async (req, res) => {
    const q = found(await one('SELECT * FROM qr_codes WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'QR code');
    res.type('image/svg+xml').send(await QRCode.toString(`${publicOrigin()}/p/q/${q.slug}`, { type: 'svg', margin: 1, width: 320 }));
  }));
  r.use(crud('/redirects', 'url_redirects', { slug: z.string().trim().regex(/^[a-z0-9-]{2,60}$/, 'Use lower-case letters, numbers and -'), target_url: z.string().trim().regex(/^https?:\/\//) }));
  r.get('/redirects-base', (_req, res) => res.json({ base: `${publicOrigin()}/p/go/` }));

  // ---- Chat widget ------------------------------------------------------------------------
  r.get('/chat-widget', h(async (req, res) => {
    const l = await one('SELECT public_id, settings FROM locations WHERE id=$1', [loc(req)]);
    res.json({ settings: { heading: 'Hi there! How can we help?', color: '#6d5efc', enabled: true, ask_phone: true, ...(l.settings.chat_widget ?? {}) },
      snippet: `<script src="${publicOrigin()}/p/widget.js" data-account="${l.public_id}" async></script>` });
  }));
  r.put('/chat-widget', h(async (req, res) => {
    const b = z.object({ heading: str(200), color: str(20), enabled: z.boolean(), ask_phone: z.boolean() }).partial().parse(req.body);
    await query(`UPDATE locations SET settings = jsonb_set(settings, '{chat_widget}', COALESCE(settings->'chat_widget','{}'::jsonb) || $2::jsonb) WHERE id=$1`, [loc(req), JSON.stringify(b)]);
    res.json({ ok: true });
  }));

  // ---- Media storage ---------------------------------------------------------------------
  r.get('/media', h(async (req, res) => {
    const rows = (await query(`SELECT id, folder, name, mime, size, public_id, created_at FROM media WHERE location_id=$1 ${req.query.folder !== undefined ? 'AND folder=$2' : ''} ORDER BY id DESC LIMIT 500`,
      req.query.folder !== undefined ? [loc(req), String(req.query.folder)] : [loc(req)])).rows;
    res.json({ items: rows.map((m) => ({ ...m, url: `${publicOrigin()}/p/m/${m.public_id}` })) });
  }));
  r.post('/media', h(async (req, res) => {
    const b = z.object({ name: str(200).min(1), mime: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/i), data: z.string(), folder: str(80).default('') }).parse(req.body);
    const buf = Buffer.from(b.data, 'base64');
    if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'Files can be up to 8 MB here.');
    const row = (await query('INSERT INTO media(location_id, folder, name, mime, size, public_id, data) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, mime, size, public_id, folder, created_at',
      [loc(req), b.folder, b.name, b.mime, buf.length, token(12), buf])).rows[0];
    res.status(201).json({ ...row, url: `${publicOrigin()}/p/m/${row.public_id}` });
  }));
  r.patch('/media/:id', h(async (req, res) => {
    const b = z.object({ name: str(200).optional(), folder: str(80).optional() }).parse(req.body);
    res.json(found((await query('UPDATE media SET name=COALESCE($3,name), folder=COALESCE($4,folder) WHERE id=$1 AND location_id=$2 RETURNING id, name, folder', [idParam(req), loc(req), b.name ?? null, b.folder ?? null])).rows[0], 'File'));
  }));
  r.delete('/media/:id', h(async (req, res) => {
    await query('DELETE FROM media WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  return r;
}
