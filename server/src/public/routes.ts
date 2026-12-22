/** Public pages anyone can open without signing in. Rendered on the server. */
import express, { Router, type Request, type Response } from 'express';
import { one, query } from '../db.js';
import { h } from '../http.js';
import { escapeHtml as e, money, publicOrigin, token } from '../util.js';
import { page, notFound } from './html.js';
import { freeSlots, localDate } from '../calendar-lib.js';
import { book } from '../calendar-lib.js';
import { fullName, logActivity, upsertContact } from '../contacts-lib.js';
import { emit, stopOnReply } from '../automation.js';
import { notifyTeam, receiveMessage } from '../messaging.js';
import { recordPayment } from '../routes/payments.js';

const ip = (req: Request) => req.ip ?? '';

// Simple per-IP limit for public POSTs (forms, bookings, chat) to slow down spam.
const hits = new Map<string, number[]>();
function limited(req: Request, max = 20) {
  const now = Date.now(); const key = `${ip(req)}:${req.path.split('/')[1]}`;
  const list = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  list.push(now); hits.set(key, list);
  return list.length > max;
}

function renderBlocks(blocks: any[], ctx: { formHtml: (publicId: string) => Promise<string>; calendarLink: (slug: string) => string }) {
  return Promise.all(blocks.map(async (b) => {
    const p = b.props ?? {};
    switch (b.type) {
      case 'hero': return `<div class="hero"><h1>${e(p.heading)}</h1><p>${e(p.subheading)}</p>${p.button ? `<a class="btn" href="${e(p.buttonLink || '#')}">${e(p.button)}</a>` : ''}</div>`;
      case 'text': return `<div class="section"><p>${e(p.text).replace(/\n/g, '<br>')}</p></div>`;
      case 'image': return p.url ? `<div class="section center"><img src="${e(p.url)}" alt="${e(p.alt)}" style="max-width:100%;border-radius:14px"></div>` : '';
      case 'video': return p.url ? `<div class="section center"><iframe src="${e(p.url)}" style="width:100%;aspect-ratio:16/9;border:0;border-radius:14px" allowfullscreen></iframe></div>` : '';
      case 'features': return `<div class="section"><div class="grid3">${(p.items ?? []).map((i: any) => `<div class="feature"><h2>${e(i.title)}</h2><p class="muted">${e(i.text)}</p></div>`).join('')}</div></div>`;
      case 'testimonials': return `<div class="section"><div class="grid3">${(p.items ?? []).map((i: any) => `<div class="feature"><p>“${e(i.quote)}”</p><p class="muted">— ${e(i.name)}</p></div>`).join('')}</div></div>`;
      case 'pricing': return `<div class="section"><div class="grid3">${(p.items ?? []).map((i: any) => `<div class="feature center"><h2>${e(i.name)}</h2><p style="font-size:28px;font-weight:800">${e(i.price)}</p><p class="muted">${e(i.text)}</p>${i.link ? `<a class="btn" href="${e(i.link)}">Choose</a>` : ''}</div>`).join('')}</div></div>`;
      case 'faq': return `<div class="section">${(p.items ?? []).map((i: any) => `<details style="background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:8px"><summary style="font-weight:600">${e(i.q)}</summary><p class="muted">${e(i.a)}</p></details>`).join('')}</div>`;
      case 'cta': return `<div class="section center"><h2>${e(p.heading)}</h2>${p.button ? `<a class="btn" href="${e(p.buttonLink || '#')}">${e(p.button)}</a>` : ''}</div>`;
      case 'form': return p.formId ? `<div class="section" id="form">${await ctx.formHtml(String(p.formId))}</div>` : '';
      case 'calendar': return p.slug ? `<div class="section center" id="book"><a class="btn" href="${e(ctx.calendarLink(String(p.slug)))}">${e(p.label || 'Book a time')}</a></div>` : '';
      case 'countdown': return p.until ? `<div class="section center"><h2>${e(p.heading || 'Offer ends in')}</h2><p style="font-size:30px;font-weight:800" data-until="${e(p.until)}" class="cd">…</p></div><script>setInterval(()=>document.querySelectorAll('.cd').forEach(el=>{const d=Math.max(0,new Date(el.dataset.until)-Date.now());el.textContent=Math.floor(d/864e5)+'d '+Math.floor(d/36e5%24)+'h '+Math.floor(d/6e4%60)+'m '+Math.floor(d/1e3%60)+'s'}),1000)</script>` : '';
      case 'divider': return '<hr style="border:0;border-top:1px solid var(--line);max-width:980px;margin:0 auto">';
      // Raw HTML is the owner's own content on their own page.
      case 'html': return `<div class="section">${String(p.html ?? '')}</div>`;
      default: return '';
    }
  })).then((parts) => parts.join(''));
}

async function formMarkup(publicId: string, opts: { embed?: boolean; error?: string; values?: Record<string, string>; inline?: boolean } = {}) {
  const f = await one('SELECT * FROM forms WHERE public_id=$1', [publicId]);
  if (!f) return '';
  const s = f.settings ?? {};
  const v = opts.values ?? {};
  const pages = Math.max(...f.fields.map((x: any) => x.page ?? 0), 0);
  const field = (x: any) => {
    const req = x.required ? ' required' : '';
    const val = e(v[x.key] ?? '');
    const name = `f_${x.key}`;
    switch (x.type) {
      case 'textarea': return `<label>${e(x.label)}</label><textarea name="${name}" placeholder="${e(x.placeholder)}"${req}>${val}</textarea>`;
      case 'select': return `<label>${e(x.label)}</label><select name="${name}"${req}><option value="">Choose…</option>${x.options.map((o: string) => `<option${o === v[x.key] ? ' selected' : ''}>${e(o)}</option>`).join('')}</select>`;
      case 'radio': return `<label>${e(x.label)}</label>${x.options.map((o: string) => `<div><label style="font-weight:400;display:flex;gap:8px;margin:6px 0"><input style="width:auto" type="radio" name="${name}" value="${e(o)}"${req}> ${e(o)}</label></div>`).join('')}`;
      case 'checkbox': case 'consent': return `<label style="font-weight:400;display:flex;gap:8px;align-items:flex-start"><input style="width:auto;margin-top:4px" type="checkbox" name="${name}" value="yes"${req}> ${e(x.label)}</label>`;
      default: {
        const type = { email: 'email', phone: 'tel', number: 'number', date: 'date' }[x.type as string] ?? 'text';
        return `<label>${e(x.label)}</label><input type="${type}" name="${name}" value="${val}" placeholder="${e(x.placeholder)}"${req}>`;
      }
    }
  };
  let body = '';
  for (let pg = 0; pg <= pages; pg++) {
    const fs = f.fields.filter((x: any) => (x.page ?? 0) === pg);
    if (!fs.length) continue;
    body += `${pages > 0 ? `<h2>Step ${pg + 1}</h2>` : ''}${fs.map(field).join('')}`;
  }
  return `<div class="card">${s.heading ? `<h1>${e(s.heading)}</h1>` : `<h1>${e(f.name)}</h1>`}${opts.error ? `<div class="error">${e(opts.error)}</div>` : ''}
    <form method="post" action="${publicOrigin()}/p/form/${e(publicId)}${opts.embed ? '?embed=1' : ''}">${body}
    <input type="text" name="website_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
    <button type="submit">${e(s.submit_text || 'Submit')}</button></form></div>`;
}

export function publicRouter() {
  const r = Router();
  r.use(express.urlencoded({ extended: false, limit: '200kb' }));

  // ---- Booking ------------------------------------------------------------------------------
  r.get('/book/:slug', h(async (req, res) => {
    const cal = await one('SELECT k.*, l.name AS business, l.timezone FROM calendars k JOIN locations l ON l.id=k.location_id WHERE k.slug=$1 AND k.active', [req.params.slug]);
    if (!cal) return res.status(404).send(notFound('calendar'));
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from)) ? String(req.query.from) : localDate(new Date(), cal.timezone);
    const { slots } = await freeSlots(cal.id, from, 7);
    const fmt = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: cal.timezone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
    const dayFmt = (d: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
    const next = new Date(`${from}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 7);
    const picked = typeof req.query.slot === 'string' ? req.query.slot : '';
    const days = Object.entries(slots).map(([d, list]) => `<h2>${dayFmt(d)}</h2>${list.length ? `<div class="slots">${list.map((s) => `<form method="get" style="margin:0"><input type="hidden" name="from" value="${from}"><button name="slot" value="${s}">${fmt(s)}</button></form>`).join('')}</div>` : '<p class="muted">No open times.</p>'}`).join('');
    const formHtml = picked ? `<div class="card" style="margin-bottom:20px"><h2>Your details for ${e(fmt(picked))}, ${e(dayFmt(localDate(new Date(picked), cal.timezone)))}</h2>
      <form method="post"><input type="hidden" name="slot" value="${e(picked)}"><label>Name</label><input name="name" required><label>Email</label><input type="email" name="email" required><label>Phone</label><input name="phone">
      <label>Anything we should know?</label><textarea name="notes"></textarea><input type="text" name="website_hp" style="position:absolute;left:-9999px" tabindex="-1"><button>Confirm booking</button></form></div>` : '';
    res.send(page(`Book ${cal.name}`, `<div class="wrap"><div class="card" style="margin-bottom:20px"><h1>${e(cal.name)}</h1><p class="muted">${e(cal.business)} · ${cal.duration_min} minutes${cal.meeting_location ? ` · ${e(cal.meeting_location)}` : ''} · times in ${e(cal.timezone)}</p>${cal.description ? `<p>${e(cal.description)}</p>` : ''}</div>
      ${formHtml}<div class="card">${days}<a class="btn ghost" href="?from=${next.toISOString().slice(0, 10)}">Next week</a></div></div>`, { color: cal.color }));
  }));

  r.post('/book/:slug', h(async (req, res) => {
    const cal = await one('SELECT * FROM calendars WHERE slug=$1 AND active', [req.params.slug]);
    if (!cal) return res.status(404).send(notFound('calendar'));
    if (req.body.website_hp || limited(req, 10)) return res.status(429).send(page('Slow down', '<div class="wrap"><div class="card"><h1>Please try again in a minute.</h1></div></div>'));
    const { name, email, phone, notes, slot } = req.body as Record<string, string>;
    if (!name || !email || !slot) return res.redirect(303, `?slot=${encodeURIComponent(slot ?? '')}`);
    const { contact } = await upsertContact(cal.location_id, { name, email, phone, source: 'booking page' });
    try {
      const appt = await book(cal.id, slot, contact.id, { source: 'booking_page', notes });
      res.redirect(303, `/p/appointment/${appt.manage_token}?new=1`);
    } catch (err) {
      res.status(409).send(page('Time taken', `<div class="wrap"><div class="card"><h1>That time was just taken</h1><p>${e((err as Error).message)}</p><a class="btn" href="/p/book/${e(cal.slug)}">Pick another time</a></div></div>`));
    }
  }));

  r.get('/appointment/:token', h(async (req, res) => {
    const a = await one(`SELECT a.*, k.name AS calendar, k.slug, l.name AS business, l.timezone FROM appointments a JOIN calendars k ON k.id=a.calendar_id JOIN locations l ON l.id=a.location_id WHERE a.manage_token=$1`, [req.params.token]);
    if (!a) return res.status(404).send(notFound('appointment'));
    const when = new Intl.DateTimeFormat('en-IN', { timeZone: a.timezone, dateStyle: 'full', timeStyle: 'short' }).format(new Date(a.start_at));
    res.send(page('Your appointment', `<div class="wrap"><div class="card"><span class="badge">${e(a.status)}</span><h1>${req.query.new ? 'You are booked!' : 'Your appointment'}</h1>
      <p><strong>${e(a.calendar)}</strong> with ${e(a.business)}</p><p>${e(when)} (${e(a.timezone)})</p>
      ${a.status !== 'cancelled' ? `<form method="post" action="/p/appointment/${e(req.params.token)}/cancel"><button class="btn ghost">Cancel this appointment</button></form><a class="btn ghost" href="/p/book/${e(a.slug)}">Book another time</a>` : ''}</div></div>`));
  }));
  r.post('/appointment/:token/cancel', h(async (req, res) => {
    const a = await one(`UPDATE appointments SET status='cancelled' WHERE manage_token=$1 AND status <> 'cancelled' RETURNING *`, [req.params.token]);
    if (a) {
      await logActivity(a.location_id, a.contact_id, 'appointment', 'Appointment cancelled by the customer');
      await notifyTeam(a.location_id, 'Appointment cancelled', 'A customer cancelled from their booking link.', '/calendars', a.assigned_to);
      await emit(a.location_id, 'appointment_status', a.contact_id, { status: 'cancelled', calendar_id: a.calendar_id });
    }
    res.redirect(303, `/p/appointment/${req.params.token}`);
  }));

  // ---- Forms, surveys, quizzes ----------------------------------------------------------------
  r.get('/form/:id', h(async (req, res) => {
    const f = await one('UPDATE forms SET views = views + 1 WHERE public_id=$1 RETURNING name, settings', [req.params.id]);
    if (!f) return res.status(404).send(notFound('form'));
    const embed = req.query.embed === '1';
    res.send(page(f.name, `<div class="wrap">${await formMarkup(req.params.id, { embed })}</div>`, { color: f.settings?.color, embed }));
  }));
  r.post('/form/:id', h(async (req, res) => {
    const f = await one('SELECT * FROM forms WHERE public_id=$1', [req.params.id]);
    if (!f) return res.status(404).send(notFound('form'));
    const embed = req.query.embed === '1';
    if (req.body.website_hp) return res.send(page('Thanks', `<div class="wrap"><div class="card"><h1>Thank you!</h1></div></div>`, { embed }));
    if (limited(req, 15)) return res.status(429).send(page('Slow down', '<div class="wrap"><div class="card"><h1>Please try again in a minute.</h1></div></div>', { embed }));
    const values: Record<string, string> = {};
    for (const x of f.fields) values[x.key] = String(req.body[`f_${x.key}`] ?? '').trim().slice(0, 5000);
    const missing = f.fields.filter((x: any) => x.required && !values[x.key]).map((x: any) => x.label);
    const typed = (t: string) => f.fields.find((x: any) => x.type === t)?.key;
    const email = typed('email') ? values[typed('email')!] : '';
    const phone = typed('phone') ? values[typed('phone')!] : '';
    if (missing.length || (!email && !phone)) {
      const msg = missing.length ? `Please fill in: ${missing.join(', ')}.` : 'Please give an email or phone number so we can reply.';
      return res.status(400).send(page(f.name, `<div class="wrap">${await formMarkup(f.public_id, { embed, error: msg, values })}</div>`, { color: f.settings?.color, embed }));
    }
    const custom: Record<string, string> = {};
    const std = new Set(['first_name', 'last_name', 'full_name', 'email', 'phone', 'company']);
    for (const x of f.fields) if (!std.has(x.type) && values[x.key]) custom[x.key] = values[x.key];
    const { contact } = await upsertContact(f.location_id, {
      name: typed('full_name') ? values[typed('full_name')!] : undefined,
      first_name: typed('first_name') ? values[typed('first_name')!] : undefined, last_name: typed('last_name') ? values[typed('last_name')!] : undefined,
      email, phone, company_name: typed('company') ? values[typed('company')!] : undefined, source: `${f.kind}: ${f.name}`, tags: f.settings?.tags ?? [], custom,
    });
    let score: number | null = null;
    if (f.kind === 'quiz') score = f.fields.reduce((s: number, x: any) => s + Number(x.points?.[values[x.key]] ?? 0), 0);
    await query('INSERT INTO form_submissions(location_id, form_id, contact_id, data, score, page_url) VALUES ($1,$2,$3,$4,$5,$6)',
      [f.location_id, f.id, contact.id, JSON.stringify(values), score, String(req.get('referer') ?? '').slice(0, 500)]);
    await logActivity(f.location_id, contact.id, 'form', `Submitted ${f.kind} "${f.name}"`);
    const ref = req.cookies?.ts_ref as string | undefined;
    if (ref) {
      const aff = await one('SELECT id FROM affiliates WHERE location_id=$1 AND code=$2 AND active', [f.location_id, ref]);
      if (aff && !(await one('SELECT 1 FROM affiliate_referrals WHERE contact_id=$1', [contact.id]))) await query('INSERT INTO affiliate_referrals(location_id, affiliate_id, contact_id) VALUES ($1,$2,$3)', [f.location_id, aff.id, contact.id]);
    }
    if (f.settings?.notify_team !== false) await notifyTeam(f.location_id, `New ${f.kind} submission`, `${fullName(contact)} filled in "${f.name}"`, `/contacts/${contact.id}`);
    await emit(f.location_id, f.kind === 'form' ? 'form_submitted' : 'survey_submitted', contact.id, { form_id: f.id });
    const redirect = String(f.settings?.redirect_url ?? '');
    if (/^https?:\/\//.test(redirect)) return res.redirect(303, redirect);
    res.send(page('Thank you', `<div class="wrap"><div class="card"><h1>Thank you!</h1><p>${e(f.settings?.thank_you || 'We will be in touch soon.')}</p>${score !== null ? `<p><strong>Your score: ${score}</strong></p>` : ''}</div></div>`, { color: f.settings?.color, embed }));
  }));

  // ---- Funnels and websites ------------------------------------------------------------------
  const sitePage = h(async (req: Request, res: Response) => {
    const site = await one('SELECT * FROM sites WHERE slug=$1', [req.params.slug]);
    if (!site || (!site.published && req.query.preview !== '1')) return res.status(404).send(notFound());
    const p = req.params.path
      ? await one('SELECT * FROM site_pages WHERE site_id=$1 AND path=$2', [site.id, req.params.path])
      : await one('SELECT * FROM site_pages WHERE site_id=$1 ORDER BY position, id LIMIT 1', [site.id]);
    if (!p) return res.status(404).send(notFound());
    if (req.query.preview !== '1') await query('UPDATE site_pages SET views = views + 1 WHERE id=$1', [p.id]);
    const pages = (await query('SELECT name, path FROM site_pages WHERE site_id=$1 ORDER BY position', [site.id])).rows;
    const nav = site.kind === 'website' && pages.length > 1 ? `<nav style="display:flex;gap:18px;justify-content:center;padding:14px;background:#fff;border-bottom:1px solid var(--line)">${pages.map((x) => `<a href="/p/s/${e(site.slug)}/${e(x.path)}" style="color:var(--ink);text-decoration:none;font-weight:600">${e(x.name)}</a>`).join('')}</nav>` : '';
    // Owner-written HTML runs in a sandbox with no access to the app's cookies or API.
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-top-navigation-by-user-activation');
    const html = await renderBlocks(p.blocks, { formHtml: (id) => formMarkup(id, { inline: true }), calendarLink: (slug) => `/p/book/${slug}` });
    res.send(page(p.seo_title || `${p.name} · ${site.name}`, nav + html, { description: p.seo_description, head: site.head_code || '' }));
  });
  r.get('/s/:slug', sitePage);
  r.get('/s/:slug/:path', sitePage);

  // ---- Blog -----------------------------------------------------------------------------------
  r.get('/blog/:account', h(async (req, res) => {
    const l = await one('SELECT id, name FROM locations WHERE public_id=$1', [req.params.account]);
    if (!l) return res.status(404).send(notFound('blog'));
    const posts = (await query(`SELECT title, slug, summary, category, COALESCE(published_at, created_at) AS at FROM blog_posts WHERE location_id=$1 AND status='published' ORDER BY at DESC`, [l.id])).rows;
    res.send(page(`${l.name} blog`, `<div class="wrap"><h1>${e(l.name)} blog</h1>${posts.map((p) => `<div class="card" style="margin:14px 0"><span class="muted">${e(p.category)}</span><h2><a href="/p/blog/${e(req.params.account)}/${e(p.slug)}">${e(p.title)}</a></h2><p class="muted">${e(p.summary)}</p></div>`).join('') || '<p class="muted">No posts yet.</p>'}</div>`));
  }));
  r.get('/blog/:account/:slug', h(async (req, res) => {
    const p = await one(`SELECT b.*, l.name AS business FROM blog_posts b JOIN locations l ON l.id=b.location_id WHERE l.public_id=$1 AND b.slug=$2 AND b.status='published'`, [req.params.account, req.params.slug]);
    if (!p) return res.status(404).send(notFound('post'));
    res.send(page(p.title, `<div class="wrap"><div class="card">${p.cover_url ? `<img src="${e(p.cover_url)}" style="width:100%;border-radius:12px">` : ''}<h1>${e(p.title)}</h1><p class="muted">${e(p.author || p.business)}</p>${e(p.body).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('')}</div><p><a href="/p/blog/${e(req.params.account)}">All posts</a></p></div>`, { description: p.summary }));
  }));

  // ---- Invoices and estimates -----------------------------------------------------------------
  r.get('/invoice/:token', h(async (req, res) => {
    const inv = await one(`SELECT i.*, c.first_name, c.last_name, c.email, l.name AS business, l.address, l.city, l.currency, l.settings AS lsettings
      FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id JOIN locations l ON l.id=i.location_id WHERE i.token=$1`, [req.params.token]);
    if (!inv || inv.status === 'draft') return res.status(404).send(notFound('invoice'));
    if (inv.status === 'sent') await query(`UPDATE invoices SET status='viewed' WHERE id=$1`, [inv.id]);
    const m = (n: number) => money(n, inv.currency);
    const rows = inv.items.map((i: any) => `<tr><td>${e(i.name)}${i.description ? `<div class="muted">${e(i.description)}</div>` : ''}</td><td class="r">${i.qty}</td><td class="r">${m(i.price)}</td><td class="r">${i.tax_percent}%</td><td class="r">${m(i.qty * i.price)}</td></tr>`).join('');
    const isEst = inv.kind === 'estimate';
    const pay = inv.lsettings?.payment_instructions as string | undefined;
    const actions = isEst
      ? (['sent', 'viewed'].includes(inv.status) ? `<form method="post" action="/p/invoice/${e(inv.token)}/accept" style="display:inline"><button>Accept estimate</button></form> <form method="post" action="/p/invoice/${e(inv.token)}/decline" style="display:inline"><button class="btn ghost">Decline</button></form>` : '')
      : (inv.status !== 'paid' && inv.status !== 'void' ? `<h2>How to pay</h2><p>${e(pay || 'Please contact us for payment details.').replace(/\n/g, '<br>')}</p>` : '');
    res.send(page(`${isEst ? 'Estimate' : 'Invoice'} ${inv.number}`, `<div class="wrap"><div class="card"><span class="badge">${e(inv.status.replace('_', ' '))}</span>
      <h1>${isEst ? 'Estimate' : 'Invoice'} ${e(inv.number)}</h1><p class="muted">From ${e(inv.business)}${inv.city ? `, ${e(inv.city)}` : ''} · To ${e(`${inv.first_name ?? ''} ${inv.last_name ?? ''}`.trim() || inv.email || '')}</p>
      <p class="muted">Issued ${e(inv.issue_date)}${inv.due_date ? ` · Due ${e(inv.due_date)}` : ''}</p>${inv.title ? `<p><strong>${e(inv.title)}</strong></p>` : ''}
      <table><tr><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Tax</th><th class="r">Amount</th></tr>${rows}
      <tr class="tot"><td colspan="4" class="r">Subtotal</td><td class="r">${m(inv.subtotal)}</td></tr>${inv.discount_percent > 0 ? `<tr class="tot"><td colspan="4" class="r">Discount ${inv.discount_percent}%</td><td class="r">−${m(inv.subtotal * inv.discount_percent / 100)}</td></tr>` : ''}
      <tr class="tot"><td colspan="4" class="r">Tax</td><td class="r">${m(inv.tax_total)}</td></tr><tr class="tot"><td colspan="4" class="r">Total</td><td class="r">${m(inv.total)}</td></tr>
      ${inv.amount_paid > 0 ? `<tr class="tot"><td colspan="4" class="r">Paid</td><td class="r">${m(inv.amount_paid)}</td></tr><tr class="tot"><td colspan="4" class="r">Balance</td><td class="r">${m(inv.total - inv.amount_paid)}</td></tr>` : ''}</table>
      ${inv.notes ? `<p class="muted">${e(inv.notes)}</p>` : ''}${actions}<p><button class="btn ghost" onclick="print()">Print or save as PDF</button></p></div></div>`));
  }));
  for (const act of ['accept', 'decline'] as const) {
    r.post(`/invoice/:token/${act}`, h(async (req, res) => {
      const inv = await one(`UPDATE invoices SET status=$2 WHERE token=$1 AND kind='estimate' AND status IN ('sent','viewed') RETURNING *`, [req.params.token, act === 'accept' ? 'accepted' : 'declined']);
      if (inv?.contact_id) {
        await logActivity(inv.location_id, inv.contact_id, 'estimate', `Estimate ${inv.number} ${act}ed by the customer`);
        await notifyTeam(inv.location_id, `Estimate ${act}ed`, `${inv.number} was ${act}ed.`, `/payments/${inv.id}`);
        if (act === 'accept') await emit(inv.location_id, 'estimate_accepted', inv.contact_id, { invoice_id: inv.id });
      }
      res.redirect(303, `/p/invoice/${req.params.token}`);
    }));
  }

  /** Product checkout link: the buyer leaves their details and gets an invoice. */
  r.get('/buy/:id', h(async (req, res) => {
    const p = await one('SELECT p.*, l.name AS business, l.currency FROM products p JOIN locations l ON l.id=p.location_id WHERE p.id=$1 AND p.active', [Number(req.params.id) || 0]);
    if (!p) return res.status(404).send(notFound('product'));
    res.send(page(p.name, `<div class="wrap"><div class="card"><h1>${e(p.name)}</h1><p class="muted">${e(p.business)}</p><p>${e(p.description)}</p><p style="font-size:24px;font-weight:800">${money(p.price, p.currency)}${p.billing !== 'one_time' ? ` / ${p.billing === 'monthly' ? 'month' : 'year'}` : ''}</p>
      <form method="post"><label>Name</label><input name="name" required><label>Email</label><input type="email" name="email" required><label>Phone</label><input name="phone"><label>Coupon code</label><input name="coupon"><input type="text" name="website_hp" style="position:absolute;left:-9999px" tabindex="-1"><button>Continue</button></form></div></div>`));
  }));
  r.post('/buy/:id', h(async (req, res) => {
    const p = await one('SELECT * FROM products WHERE id=$1 AND active', [Number(req.params.id) || 0]);
    if (!p) return res.status(404).send(notFound('product'));
    if (req.body.website_hp || limited(req, 10)) return res.status(429).send(page('Slow down', '<div class="wrap"><div class="card"><h1>Please try again in a minute.</h1></div></div>'));
    const { name, email, phone, coupon } = req.body as Record<string, string>;
    if (!name || !email) return res.redirect(303, `/p/buy/${p.id}`);
    const { contact } = await upsertContact(p.location_id, { name, email, phone, source: 'payment link' });
    let disc = 0;
    if (coupon) {
      const c = await one(`UPDATE coupons SET uses = uses + 1 WHERE location_id=$1 AND upper(code)=upper($2) AND active AND (expires_on IS NULL OR expires_on >= CURRENT_DATE) AND (max_uses IS NULL OR uses < max_uses) RETURNING percent_off`, [p.location_id, coupon]);
      disc = c?.percent_off ?? 0;
    }
    const { totals, nextNumber } = await import('../routes/payments.js');
    const items = [{ name: p.name, description: p.description, qty: 1, price: p.price, tax_percent: p.tax_percent, product_id: p.id }];
    const t = totals(items, disc);
    const tok = token();
    await query(`INSERT INTO invoices(location_id, kind, number, contact_id, title, items, discount_percent, coupon_code, subtotal, tax_total, total, token, status, sent_at, due_date, recurring, next_run)
      VALUES ($1,'invoice',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'sent',now(), CURRENT_DATE, $12, CASE WHEN $12::text IS NULL THEN NULL ELSE CURRENT_DATE + CASE $12::text WHEN 'monthly' THEN interval '1 month' ELSE interval '1 year' END END)`,
      [p.location_id, await nextNumber(null, p.location_id, 'invoice'), contact.id, p.name, JSON.stringify(items), disc, coupon || null, t.subtotal, t.tax_total, t.total, tok, p.billing === 'one_time' ? null : p.billing]);
    await notifyTeam(p.location_id, 'New order', `${fullName(contact)} started buying ${p.name}`, '/payments');
    res.redirect(303, `/p/invoice/${tok}`);
  }));

  // ---- Documents and contracts ------------------------------------------------------------------
  r.get('/doc/:token', h(async (req, res) => {
    const d = await one('SELECT d.*, l.name AS business FROM documents d JOIN locations l ON l.id=d.location_id WHERE d.token=$1 AND NOT d.is_template', [req.params.token]);
    if (!d || d.status === 'draft') return res.status(404).send(notFound('document'));
    if (d.status === 'sent') await query(`UPDATE documents SET status='viewed' WHERE id=$1`, [d.id]);
    const sign = d.status === 'signed'
      ? `<p><span class="badge">signed</span> by ${e(d.signer_name)} on ${e(new Date(d.signed_at).toUTCString())}</p>`
      : `<form method="post"><label>Type your full name to sign</label><input name="name" required><label style="font-weight:400;display:flex;gap:8px"><input style="width:auto" type="checkbox" name="agree" value="yes" required> I have read this document and sign it electronically.</label><button>Sign document</button></form>`;
    res.send(page(d.title, `<div class="wrap"><div class="card"><p class="muted">${e(d.business)}</p><h1>${e(d.title)}</h1>${e(d.body).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('')}<hr>${sign}</div></div>`));
  }));
  r.post('/doc/:token', h(async (req, res) => {
    const { name, agree } = req.body as Record<string, string>;
    if (!name?.trim() || agree !== 'yes') return res.redirect(303, `/p/doc/${req.params.token}`);
    const d = await one(`UPDATE documents SET status='signed', signer_name=$2, signed_at=now(), signer_ip=$3 WHERE token=$1 AND status IN ('sent','viewed') RETURNING *`, [req.params.token, name.trim().slice(0, 120), ip(req)]);
    if (d?.contact_id) {
      await logActivity(d.location_id, d.contact_id, 'document', `Signed "${d.title}"`);
      await notifyTeam(d.location_id, 'Document signed', `"${d.title}" was signed by ${name}`, '/payments/documents');
      await emit(d.location_id, 'document_signed', d.contact_id, { document_id: d.id });
    }
    res.redirect(303, `/p/doc/${req.params.token}`);
  }));

  // ---- Reviews -------------------------------------------------------------------------------------
  r.get('/review/:token', h(async (req, res) => {
    const rr = await one('SELECT r.*, l.name AS business, l.google_review_url FROM review_requests r JOIN locations l ON l.id=r.location_id WHERE r.token=$1', [req.params.token]);
    if (!rr) return res.status(404).send(notFound('review link'));
    if (!rr.clicked_at) await query('UPDATE review_requests SET clicked_at=now() WHERE id=$1', [rr.id]);
    const rating = Number(req.query.rating);
    if (rating >= 1 && rating <= 5) {
      await query('UPDATE review_requests SET rating=$2 WHERE id=$1', [rr.id, rating]);
      if (rating >= 4 && /^https?:\/\//.test(rr.google_review_url ?? '')) return res.redirect(303, rr.google_review_url);
      return res.send(page('Your feedback', `<div class="wrap"><div class="card"><h1>Thank you for rating us ${rating}/5</h1><p>Tell us a little more${rating < 4 ? ' so we can do better' : ''}:</p>
        <form method="post"><input type="hidden" name="rating" value="${rating}"><label>Your name</label><input name="name" required><label>Your review</label><textarea name="body" required></textarea><button>Send</button></form></div></div>`));
    }
    res.send(page(`Review ${rr.business}`, `<div class="wrap"><div class="card center"><h1>How was your experience with ${e(rr.business)}?</h1><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<a href="?rating=${n}" aria-label="${n} stars">★</a>`).join('')}</div></div></div>`));
  }));
  r.post('/review/:token', h(async (req, res) => {
    const rr = await one('SELECT * FROM review_requests WHERE token=$1', [req.params.token]);
    if (!rr) return res.status(404).send(notFound('review link'));
    const { name, body, rating } = req.body as Record<string, string>;
    const n = Math.min(5, Math.max(1, Number(rating) || 3));
    if (!(await one('SELECT 1 FROM reviews WHERE contact_id=$1 AND platform=$2 AND review_at > now() - interval \'1 day\'', [rr.contact_id, 'internal']))) {
      await query(`INSERT INTO reviews(location_id, platform, reviewer, rating, body, contact_id, show_in_widget) VALUES ($1,'internal',$2,$3,$4,$5,$6)`, [rr.location_id, String(name).slice(0, 120), n, String(body ?? '').slice(0, 5000), rr.contact_id, n >= 4]);
      await notifyTeam(rr.location_id, `New ${n}-star feedback`, String(body ?? '').slice(0, 140), '/reputation');
      await emit(rr.location_id, 'review_received', rr.contact_id, { rating: n });
    }
    res.send(page('Thank you', '<div class="wrap"><div class="card"><h1>Thank you for your feedback!</h1></div></div>'));
  }));
  r.get('/reviews/:account', h(async (req, res) => {
    const l = await one('SELECT id, name FROM locations WHERE public_id=$1', [req.params.account]);
    if (!l) return res.status(404).send(notFound());
    const rows = (await query(`SELECT reviewer, rating, body, review_at FROM reviews WHERE location_id=$1 AND show_in_widget AND rating >= 4 ORDER BY review_at DESC LIMIT 12`, [l.id])).rows;
    res.send(page(`${l.name} reviews`, `<div class="wrap"><div class="grid3">${rows.map((x) => `<div class="feature"><div style="color:#f2b01e">${'★'.repeat(x.rating)}</div><p>${e(x.body)}</p><p class="muted">— ${e(x.reviewer)}</p></div>`).join('') || '<p class="muted">No reviews yet.</p>'}</div></div>`, { embed: true }));
  }));

  // ---- Courses (members area) -----------------------------------------------------------------------
  r.get('/learn/:token', h(async (req, res) => {
    const a = await one(`SELECT a.*, c.title, c.description, c.published, c.certificate, k.first_name FROM course_access a JOIN courses c ON c.id=a.course_id JOIN contacts k ON k.id=a.contact_id WHERE a.token=$1`, [req.params.token]);
    if (!a || !a.published) return res.status(404).send(notFound('course'));
    const lessons = (await query('SELECT * FROM course_lessons WHERE course_id=$1 ORDER BY position, id', [a.course_id])).rows;
    const done = new Set((await query('SELECT lesson_id FROM lesson_progress WHERE access_id=$1', [a.id])).rows.map((x) => x.lesson_id));
    const cur = lessons.find((l) => String(l.id) === String(req.query.lesson)) ?? lessons.find((l) => !done.has(l.id)) ?? lessons[0];
    const modules = [...new Set(lessons.map((l) => l.module))];
    const list = modules.map((m) => `<h2>${e(m)}</h2>${lessons.filter((l) => l.module === m).map((l) => `<a href="?lesson=${l.id}"${l.id === cur?.id ? ' style="font-weight:700"' : ''}>${done.has(l.id) ? '<span class="done">✓</span> ' : ''}${e(l.title)}</a>`).join('')}`).join('');
    const finished = lessons.length > 0 && lessons.every((l) => done.has(l.id));
    const body = cur ? `${cur.video_url ? `<iframe src="${e(cur.video_url)}" style="width:100%;aspect-ratio:16/9;border:0;border-radius:12px" allowfullscreen></iframe>` : ''}<h1>${e(cur.title)}</h1>${e(cur.body).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('')}
      ${done.has(cur.id) ? '<p class="done">Completed</p>' : `<form method="post"><input type="hidden" name="lesson" value="${cur.id}"><button>Mark as complete</button></form>`}` : '<p class="muted">Lessons are on the way.</p>';
    res.send(page(a.title, `<div class="wrap"><p class="muted">Hi ${e(a.first_name || 'there')} · ${done.size}/${lessons.length} lessons done${finished && a.certificate ? ' · <strong>Certificate earned</strong>' : ''}</p>
      <div style="display:grid;grid-template-columns:minmax(0,1fr) 240px;gap:20px"><div class="card">${body}</div><div class="card lesson-list"><h1 style="font-size:18px">${e(a.title)}</h1>${list}</div></div></div>`));
  }));
  r.post('/learn/:token', h(async (req, res) => {
    const a = await one('SELECT * FROM course_access WHERE token=$1', [req.params.token]);
    const lesson = Number(req.body.lesson);
    if (a && (await one('SELECT 1 FROM course_lessons WHERE id=$1 AND course_id=$2', [lesson, a.course_id]))) {
      await query('INSERT INTO lesson_progress(access_id, lesson_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [a.id, lesson]);
      const left = await one('SELECT count(*)::int AS n FROM course_lessons l WHERE l.course_id=$1 AND NOT EXISTS (SELECT 1 FROM lesson_progress p WHERE p.access_id=$2 AND p.lesson_id=l.id)', [a.course_id, a.id]);
      if (left.n === 0) await query('UPDATE course_access SET completed_at=COALESCE(completed_at, now()) WHERE id=$1', [a.id]);
    }
    res.redirect(303, `/p/learn/${req.params.token}`);
  }));

  // ---- Links: trigger links, QR codes, short links, affiliate links, media ------------------------
  r.get('/l/:slug', h(async (req, res) => {
    const l = await one('UPDATE trigger_links SET clicks = clicks + 1 WHERE slug=$1 RETURNING *', [req.params.slug]);
    if (!l) return res.status(404).send(notFound('link'));
    const cid = Number(req.query.c);
    if (cid && (await one('SELECT 1 FROM contacts WHERE id=$1 AND location_id=$2', [cid, l.location_id]))) {
      await logActivity(l.location_id, cid, 'trigger_link', `Clicked "${l.name}"`);
      await emit(l.location_id, 'trigger_link_clicked', cid, { link_id: l.id });
    }
    res.redirect(302, l.url);
  }));
  r.get('/q/:slug', h(async (req, res) => {
    const q = await one('UPDATE qr_codes SET scans = scans + 1 WHERE slug=$1 RETURNING target_url', [req.params.slug]);
    q ? res.redirect(302, q.target_url) : res.status(404).send(notFound('link'));
  }));
  r.get('/go/:slug', h(async (req, res) => {
    const q = await one('UPDATE url_redirects SET hits = hits + 1 WHERE slug=$1 RETURNING target_url', [req.params.slug]);
    q ? res.redirect(302, q.target_url) : res.status(404).send(notFound('link'));
  }));
  r.get('/ref/:code', h(async (req, res) => {
    const a = await one('SELECT a.*, l.website FROM affiliates a JOIN locations l ON l.id=a.location_id WHERE a.code=upper($1) AND a.active', [req.params.code]);
    if (!a) return res.status(404).send(notFound('link'));
    res.cookie('ts_ref', a.code, { maxAge: 60 * 86400_000, sameSite: 'lax', httpOnly: true });
    const to = String(req.query.to ?? a.website ?? '');
    res.redirect(302, /^https?:\/\//.test(to) ? to : '/');
  }));
  r.get('/m/:id', h(async (req, res) => {
    const m = await one('SELECT mime, data, name FROM media WHERE public_id=$1', [req.params.id]);
    if (!m) return res.status(404).send('Not found');
    const safe = /^(image\/(png|jpe?g|gif|webp)|video\/|audio\/|application\/pdf)/.test(m.mime);
    res.setHeader('Content-Type', safe ? m.mime : 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!safe) res.setHeader('Content-Disposition', `attachment; filename="${String(m.name).replace(/[^\w.-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(m.data);
  }));

  // ---- Chat widget -----------------------------------------------------------------------------------
  r.get('/widget.js', h(async (_req, res) => {
    const origin = publicOrigin();
    res.type('application/javascript').send(`(function(){var s=document.currentScript;var a=s&&s.getAttribute('data-account');if(!a)return;
var b=document.createElement('button');b.textContent='Chat with us';b.style.cssText='position:fixed;right:20px;bottom:20px;z-index:99999;background:#6d5efc;color:#fff;border:0;border-radius:24px;padding:12px 18px;font:600 14px system-ui;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.2)';
var f=document.createElement('iframe');f.src='${origin}/p/chat/'+encodeURIComponent(a);f.style.cssText='position:fixed;right:20px;bottom:76px;width:340px;height:460px;border:0;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.25);z-index:99999;display:none;background:#fff';
b.onclick=function(){f.style.display=f.style.display==='none'?'block':'none'};document.body.appendChild(f);document.body.appendChild(b);})();`);
  }));
  r.get('/chat/:account', h(async (req, res) => {
    const l = await one('SELECT name, settings FROM locations WHERE public_id=$1', [req.params.account]);
    if (!l || l.settings?.chat_widget?.enabled === false) return res.status(404).send(notFound());
    const w = l.settings?.chat_widget ?? {};
    res.send(page(`Chat with ${l.name}`, `<div class="wrap"><h1 style="font-size:18px">${e(w.heading || `Hi! How can ${l.name} help?`)}</h1>
      ${req.query.sent ? '<p class="done">Thanks! We got your message and will reply by text or email.</p>' : `<form method="post"><label>Name</label><input name="name" required>${w.ask_phone !== false ? '<label>Mobile number</label><input name="phone" required>' : ''}<label>Email</label><input type="email" name="email"><label>Message</label><textarea name="message" required></textarea><input type="text" name="website_hp" style="position:absolute;left:-9999px" tabindex="-1"><button>Send</button></form>`}</div>`, { embed: true, color: w.color }));
  }));
  r.post('/chat/:account', h(async (req, res) => {
    const l = await one('SELECT id FROM locations WHERE public_id=$1', [req.params.account]);
    if (!l) return res.status(404).send(notFound());
    if (req.body.website_hp || limited(req, 8)) return res.redirect(303, `/p/chat/${req.params.account}?sent=1`);
    const { name, phone, email, message } = req.body as Record<string, string>;
    if (!message?.trim() || (!phone && !email)) return res.redirect(303, `/p/chat/${req.params.account}`);
    const { contact } = await upsertContact(l.id, { name, phone, email, source: 'chat widget' });
    await receiveMessage(l.id, contact.id, 'live_chat', message.trim().slice(0, 5000));
    await stopOnReply(l.id, contact.id);
    await notifyTeam(l.id, 'New chat message', `${fullName(contact)}: ${message.slice(0, 100)}`, '/conversations');
    await emit(l.id, 'inbound_message', contact.id, { channel: 'live_chat' });
    res.redirect(303, `/p/chat/${req.params.account}?sent=1`);
  }));

  return r;
}

export const _keep = recordPayment;
