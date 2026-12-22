import { Router } from 'express';
import { z } from 'zod';
import { one, query, withTransaction } from '../db.js';
import { COOKIE, MODULES, adminOnly, allowed, audit, checkPassword, gate, hashPassword, requireAuth, setSession, validPassword } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError, businessViewUrl, decrypt, encrypt, publicOrigin, sha256, token } from '../util.js';
import { createLocation, rotateApiToken } from '../setup.js';
import { crud, optStr, str } from '../crud.js';

const email = z.string().trim().toLowerCase().email('Enter a valid email address.');

/** Sign-up, sign-in, password reset and invites. Mounted before requireAuth. */
export function authRouter() {
  const r = Router();

  r.post('/auth/signup', h(async (req, res) => {
    const b = z.object({ name: str(120).min(1, 'Enter your name.'), email, password: z.string(), businessName: str(160).min(1, 'Enter your business name.'), phone: optStr(30) }).parse(req.body);
    validPassword(b.password);
    if (await one('SELECT 1 FROM users WHERE email=$1', [b.email])) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
    const pw = await hashPassword(b.password);
    const out = await withTransaction(async (db) => {
      const u = (await db.query('INSERT INTO users(email, password_hash, name, phone) VALUES ($1,$2,$3,$4) RETURNING id', [b.email, pw, b.name, b.phone ?? null])).rows[0];
      const a = (await db.query('INSERT INTO agencies(name) VALUES ($1) RETURNING id', [b.businessName])).rows[0];
      await db.query(`INSERT INTO agency_users(agency_id, user_id, role) VALUES ($1,$2,'admin')`, [a.id, u.id]);
      const l = await createLocation(db, a.id, u.id, { name: b.businessName, email: b.email, phone: b.phone });
      return { userId: u.id, locationId: l.id };
    });
    setSession(res, out);
    res.status(201).json({ ok: true });
  }));

  r.post('/auth/login', h(async (req, res) => {
    const b = z.object({ email, password: z.string() }).parse(req.body);
    const u = await one('SELECT * FROM users WHERE email=$1', [b.email]);
    if (!u || !(await checkPassword(b.password, u.password_hash))) throw new HttpError(401, 'That email and password do not match.');
    const l = await one('SELECT location_id FROM location_users WHERE user_id=$1 ORDER BY location_id LIMIT 1', [u.id]);
    if (!l) throw new HttpError(403, 'Your user is not part of any account yet.');
    setSession(res, { userId: u.id, locationId: l.location_id });
    res.json({ ok: true });
  }));

  r.post('/auth/logout', (_req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true }); });

  r.post('/auth/forgot', h(async (req, res) => {
    const b = z.object({ email }).parse(req.body);
    const u = await one('SELECT id FROM users WHERE email=$1', [b.email]);
    let devLink: string | undefined;
    if (u) {
      const t = token();
      await query(`INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 hour')`, [u.id, sha256(t)]);
      const link = `${publicOrigin()}/reset?token=${t}`;
      await query('INSERT INTO outbound_log(channel, recipient, subject, body, provider) VALUES ($1,$2,$3,$4,$5)', ['email', b.email, 'Reset your TeamSight password', link, process.env.MESSAGING_PROVIDER ?? 'log']);
      if (process.env.NODE_ENV !== 'production') devLink = link;
    }
    // Same answer whether or not the email exists.
    res.json({ ok: true, ...(devLink ? { devLink } : {}) });
  }));

  r.post('/auth/reset', h(async (req, res) => {
    const b = z.object({ token: z.string(), password: z.string() }).parse(req.body);
    validPassword(b.password);
    const row = await one(`SELECT * FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()`, [sha256(b.token)]);
    if (!row) throw new HttpError(400, 'This reset link has expired. Ask for a new one.');
    await query('UPDATE users SET password_hash=$2 WHERE id=$1', [row.user_id, await hashPassword(b.password)]);
    await query('UPDATE password_resets SET used_at=now() WHERE id=$1', [row.id]);
    res.json({ ok: true });
  }));

  r.get('/auth/invite/:token', h(async (req, res) => {
    const inv = found(await one(`SELECT i.email, i.name, l.name AS location FROM invites i JOIN locations l ON l.id=i.location_id WHERE token_hash=$1 AND accepted_at IS NULL`, [sha256(req.params.token)]), 'Invite');
    res.json({ ...inv, hasAccount: !!(await one('SELECT 1 FROM users WHERE email=$1', [inv.email])) });
  }));

  r.post('/auth/invite/:token', h(async (req, res) => {
    const inv = found(await one(`SELECT * FROM invites WHERE token_hash=$1 AND accepted_at IS NULL`, [sha256(req.params.token)]), 'Invite');
    const b = z.object({ name: str(120).optional(), password: z.string() }).parse(req.body);
    let u = await one('SELECT * FROM users WHERE email=$1', [inv.email]);
    if (u) {
      if (!(await checkPassword(b.password, u.password_hash))) throw new HttpError(401, 'Enter the password of your existing TeamSight user.');
    } else {
      validPassword(b.password);
      u = (await query('INSERT INTO users(email, password_hash, name) VALUES ($1,$2,$3) RETURNING *', [inv.email, await hashPassword(b.password), b.name || inv.name])).rows[0];
    }
    await query(`INSERT INTO location_users(location_id, user_id, role, permissions) VALUES ($1,$2,$3,$4)
                 ON CONFLICT (location_id, user_id) DO UPDATE SET role=EXCLUDED.role, permissions=EXCLUDED.permissions`, [inv.location_id, u.id, inv.role, inv.permissions]);
    await query('UPDATE invites SET accepted_at=now() WHERE id=$1', [inv.id]);
    setSession(res, { userId: u.id, locationId: inv.location_id });
    res.json({ ok: true });
  }));

  return r;
}

/** Everything about the signed-in person, their sub-accounts, team and account settings. */
export function accountRouter() {
  const r = Router();

  r.get('/me', h(async (req, res) => {
    const s = req.session!;
    const user = await one('SELECT id, email, name, phone FROM users WHERE id=$1', [s.userId]);
    const location = await one('SELECT id, public_id, agency_id, name, email, phone, website, address, city, state, country, timezone, currency, logo_url, google_review_url, settings FROM locations WHERE id=$1', [s.locationId]);
    const locations = (await query(`SELECT l.id, l.name, l.city FROM location_users lu JOIN locations l ON l.id=lu.location_id WHERE lu.user_id=$1 ORDER BY l.name`, [s.userId])).rows;
    const links = (await query(`SELECT id, name, url, icon, open_mode FROM menu_links WHERE agency_id=$1 AND (location_id IS NULL OR location_id=$2) AND (NOT admins_only OR $3) ORDER BY position, id`,
      [location.agency_id, s.locationId, s.role === 'admin'])).rows;
    const unread = (await one('SELECT count(*)::int AS n FROM notifications WHERE location_id=$1 AND user_id=$2 AND read_at IS NULL', [s.locationId, s.userId])).n;
    res.json({
      user, location, locations, menuLinks: links, role: s.role, agencyAdmin: s.agencyAdmin, onlyAssigned: s.onlyAssigned,
      modules: MODULES.filter((m) => allowed(s, m)), unreadNotifications: unread, businessViewUrl: businessViewUrl(), publicOrigin: publicOrigin(),
    });
  }));

  r.post('/switch-location', h(async (req, res) => {
    const { locationId } = z.object({ locationId: z.number().int() }).parse(req.body);
    if (!(await one('SELECT 1 FROM location_users WHERE user_id=$1 AND location_id=$2', [uid(req), locationId]))) throw new HttpError(403, 'You are not part of that account.');
    setSession(res, { userId: uid(req), locationId });
    res.json({ ok: true });
  }));

  r.patch('/me/profile', h(async (req, res) => {
    const b = z.object({ name: str(120).optional(), phone: optStr(30), password: z.string().optional(), currentPassword: z.string().optional() }).parse(req.body);
    if (b.password) {
      validPassword(b.password);
      const u = await one('SELECT password_hash FROM users WHERE id=$1', [uid(req)]);
      if (!(await checkPassword(b.currentPassword ?? '', u.password_hash))) throw new HttpError(400, 'Your current password is not right.');
      await query('UPDATE users SET password_hash=$2 WHERE id=$1', [uid(req), await hashPassword(b.password)]);
    }
    await query('UPDATE users SET name=COALESCE($2,name), phone=COALESCE($3,phone) WHERE id=$1', [uid(req), b.name ?? null, b.phone ?? null]);
    res.json({ ok: true });
  }));

  // ---- Agency view: sub-accounts ---------------------------------------------
  r.get('/agency/locations', h(async (req, res) => {
    if (!req.session!.agencyAdmin) throw new HttpError(403, 'Only agency admins see every sub-account.');
    const a = await one('SELECT agency_id FROM locations WHERE id=$1', [loc(req)]);
    const rows = (await query(`SELECT l.id, l.name, l.city, l.email, l.created_at,
        (SELECT count(*)::int FROM contacts c WHERE c.location_id=l.id AND c.deleted_at IS NULL) AS contacts,
        (SELECT count(*)::int FROM location_users u WHERE u.location_id=l.id) AS users
      FROM locations l WHERE l.agency_id=$1 ORDER BY l.name`, [a.agency_id])).rows;
    res.json({ items: rows });
  }));

  r.post('/agency/locations', h(async (req, res) => {
    if (!req.session!.agencyAdmin) throw new HttpError(403, 'Only agency admins can add sub-accounts.');
    const b = z.object({ name: str(160).min(1), email: optStr(200), phone: optStr(30) }).parse(req.body);
    const a = await one('SELECT agency_id FROM locations WHERE id=$1', [loc(req)]);
    const l = await withTransaction(async (db) => {
      const l = await createLocation(db, a.agency_id, uid(req), b);
      // Other agency admins get access too.
      await db.query(`INSERT INTO location_users(location_id, user_id, role) SELECT $1, user_id, 'admin' FROM agency_users WHERE agency_id=$2 AND role='admin' ON CONFLICT DO NOTHING`, [l.id, a.agency_id]);
      return l;
    });
    await audit(req, 'created', 'location', l.id);
    res.status(201).json(l);
  }));

  // ---- Notifications ------------------------------------------------------------
  r.get('/notifications', h(async (req, res) => {
    res.json({ items: (await query('SELECT * FROM notifications WHERE location_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 50', [loc(req), uid(req)])).rows });
  }));
  r.post('/notifications/read', h(async (req, res) => {
    await query('UPDATE notifications SET read_at=now() WHERE location_id=$1 AND user_id=$2 AND read_at IS NULL', [loc(req), uid(req)]);
    res.json({ ok: true });
  }));

  // ---- Settings (admins, or users given the Settings area) ----------------------
  const s = Router();
  s.use('/settings', gate('settings'));

  s.patch('/settings/business', h(async (req, res) => {
    const b = z.object({
      name: str(160).optional(), email: optStr(200), phone: optStr(30), website: optStr(300), address: optStr(300), city: optStr(100), state: optStr(100),
      country: optStr(60), timezone: optStr(60), currency: optStr(3), logo_url: optStr(1000), google_review_url: optStr(1000),
    }).parse(req.body);
    const keys = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
    if (keys.length) await query(`UPDATE locations SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [loc(req), ...keys.map((k) => (b as any)[k])]);
    await audit(req, 'updated', 'business_profile', loc(req), { fields: keys });
    res.json({ ok: true });
  }));

  s.patch('/settings/options', h(async (req, res) => {
    const b = z.record(z.unknown()).parse(req.body);
    await query(`UPDATE locations SET settings = settings || $2::jsonb WHERE id=$1`, [loc(req), JSON.stringify(b)]);
    res.json({ ok: true });
  }));

  // Team
  s.get('/settings/users', h(async (req, res) => {
    const users = (await query(`SELECT u.id, u.name, u.email, u.phone, lu.role, lu.permissions, lu.only_assigned FROM location_users lu JOIN users u ON u.id=lu.user_id WHERE lu.location_id=$1 ORDER BY u.name`, [loc(req)])).rows;
    const invites = (await query('SELECT id, email, name, role, created_at FROM invites WHERE location_id=$1 AND accepted_at IS NULL ORDER BY id DESC', [loc(req)])).rows;
    res.json({ users, invites, modules: MODULES });
  }));

  s.post('/settings/invites', adminOnly, h(async (req, res) => {
    const b = z.object({ email, name: str(120).default(''), role: z.enum(['admin', 'user']).default('user'), permissions: z.record(z.boolean()).default({}) }).parse(req.body);
    const t = token();
    const inv = (await query('INSERT INTO invites(location_id, email, name, role, permissions, token_hash, invited_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [loc(req), b.email, b.name, b.role, JSON.stringify(b.permissions), sha256(t), uid(req)])).rows[0];
    const link = `${publicOrigin()}/invite/${t}`;
    await query('INSERT INTO outbound_log(location_id, channel, recipient, subject, body, provider) VALUES ($1,$2,$3,$4,$5,$6)', [loc(req), 'email', b.email, 'You are invited to TeamSight', link, process.env.MESSAGING_PROVIDER ?? 'log']);
    await audit(req, 'invited', 'user', inv.id, { email: b.email, role: b.role });
    res.status(201).json({ id: inv.id, link });
  }));

  s.delete('/settings/invites/:id', adminOnly, h(async (req, res) => {
    await query('DELETE FROM invites WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  s.patch('/settings/users/:id', adminOnly, h(async (req, res) => {
    const b = z.object({ role: z.enum(['admin', 'user']).optional(), permissions: z.record(z.boolean()).optional(), only_assigned: z.boolean().optional() }).parse(req.body);
    if (idParam(req) === uid(req) && b.role === 'user') throw new HttpError(400, 'You cannot remove your own admin role.');
    await query(`UPDATE location_users SET role=COALESCE($3,role), permissions=COALESCE($4,permissions), only_assigned=COALESCE($5,only_assigned) WHERE location_id=$1 AND user_id=$2`,
      [loc(req), idParam(req), b.role ?? null, b.permissions ? JSON.stringify(b.permissions) : null, b.only_assigned ?? null]);
    await audit(req, 'updated', 'user', idParam(req), b);
    res.json({ ok: true });
  }));

  s.delete('/settings/users/:id', adminOnly, h(async (req, res) => {
    if (idParam(req) === uid(req)) throw new HttpError(400, 'You cannot remove yourself.');
    await query('DELETE FROM location_users WHERE location_id=$1 AND user_id=$2', [loc(req), idParam(req)]);
    await audit(req, 'removed', 'user', idParam(req));
    res.json({ ok: true });
  }));

  // Sidebar links to other apps (BusinessView by default)
  s.get('/settings/menu-links', h(async (req, res) => {
    const a = await one('SELECT agency_id FROM locations WHERE id=$1', [loc(req)]);
    res.json({ items: (await query('SELECT * FROM menu_links WHERE agency_id=$1 AND (location_id IS NULL OR location_id=$2) ORDER BY position, id', [a.agency_id, loc(req)])).rows });
  }));
  const linkBody = z.object({
    name: str(60).min(1), url: z.string().trim().regex(/^https?:\/\//, 'The link should start with https://'), icon: str(30).default('link'),
    open_mode: z.enum(['new_tab', 'embed', 'same_tab']).default('new_tab'), admins_only: z.boolean().default(false), all_accounts: z.boolean().default(false), position: z.number().int().default(0),
  });
  s.post('/settings/menu-links', adminOnly, h(async (req, res) => {
    const b = linkBody.parse(req.body);
    const a = await one('SELECT agency_id FROM locations WHERE id=$1', [loc(req)]);
    const row = (await query('INSERT INTO menu_links(agency_id, location_id, name, url, icon, open_mode, admins_only, position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [a.agency_id, b.all_accounts ? null : loc(req), b.name, b.url, b.icon, b.open_mode, b.admins_only, b.position])).rows[0];
    res.status(201).json(row);
  }));
  s.patch('/settings/menu-links/:id', adminOnly, h(async (req, res) => {
    const b = linkBody.partial().parse(req.body);
    const a = await one('SELECT agency_id FROM locations WHERE id=$1', [loc(req)]);
    const row = found((await query(`UPDATE menu_links SET name=COALESCE($3,name), url=COALESCE($4,url), icon=COALESCE($5,icon), open_mode=COALESCE($6,open_mode),
        admins_only=COALESCE($7,admins_only), position=COALESCE($8,position) WHERE id=$1 AND agency_id=$2 RETURNING *`,
      [idParam(req), a.agency_id, b.name ?? null, b.url ?? null, b.icon ?? null, b.open_mode ?? null, b.admins_only ?? null, b.position ?? null])).rows[0]);
    res.json(row);
  }));
  s.delete('/settings/menu-links/:id', adminOnly, h(async (req, res) => {
    const a = await one('SELECT agency_id FROM locations WHERE id=$1', [loc(req)]);
    await query('DELETE FROM menu_links WHERE id=$1 AND agency_id=$2', [idParam(req), a.agency_id]);
    res.json({ ok: true });
  }));

  // Private API token (used by BusinessView's CRM connection and any other app)
  s.get('/settings/api', h(async (req, res) => {
    const l = await one('SELECT public_id, api_token_hint FROM locations WHERE id=$1', [loc(req)]);
    res.json({ locationId: l.public_id, tokenHint: l.api_token_hint, apiBase: `${publicOrigin()}/api/v1`, appLink: `${publicOrigin()}/`, businessViewUrl: businessViewUrl() });
  }));
  s.post('/settings/api/token', adminOnly, h(async (req, res) => {
    const t = await rotateApiToken({ query: query as any }, loc(req));
    await audit(req, 'rotated', 'api_token', loc(req));
    res.json({ token: t });
  }));

  // Integrations: settings in clear, secrets encrypted and never sent back.
  s.get('/settings/integrations', h(async (req, res) => {
    const rows = (await query('SELECT id, kind, settings, status, updated_at, secrets IS NOT NULL AS has_secrets FROM integrations WHERE location_id=$1', [loc(req)])).rows;
    res.json({ items: rows });
  }));
  s.put('/settings/integrations/:kind', adminOnly, h(async (req, res) => {
    const b = z.object({ settings: z.record(z.string()).default({}), secrets: z.record(z.string()).default({}) }).parse(req.body);
    const kind = z.string().regex(/^[a-z0-9_]{2,40}$/).parse(req.params.kind);
    const existing = await one('SELECT secrets FROM integrations WHERE location_id=$1 AND kind=$2', [loc(req), kind]);
    const prev = existing?.secrets ? JSON.parse(decrypt(existing.secrets)) : {};
    const merged = { ...prev, ...Object.fromEntries(Object.entries(b.secrets).filter(([, v]) => v)) };
    await query(`INSERT INTO integrations(location_id, kind, settings, secrets) VALUES ($1,$2,$3,$4)
                 ON CONFLICT (location_id, kind) DO UPDATE SET settings=EXCLUDED.settings, secrets=EXCLUDED.secrets, status='connected', updated_at=now()`,
      [loc(req), kind, JSON.stringify(b.settings), Object.keys(merged).length ? encrypt(JSON.stringify(merged)) : null]);
    await audit(req, 'connected', 'integration', null, { kind });
    res.json({ ok: true });
  }));
  s.delete('/settings/integrations/:kind', adminOnly, h(async (req, res) => {
    await query('DELETE FROM integrations WHERE location_id=$1 AND kind=$2', [loc(req), req.params.kind]);
    await audit(req, 'disconnected', 'integration', null, { kind: req.params.kind });
    res.json({ ok: true });
  }));

  s.get('/settings/audit-logs', h(async (req, res) => {
    res.json({ items: (await query(`SELECT a.*, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.location_id=$1 ORDER BY a.id DESC LIMIT 300`, [loc(req)])).rows });
  }));

  s.use(crud('/settings/custom-fields', 'custom_fields', {
    object: z.enum(['contact', 'opportunity']).default('contact'), key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,40}$/, 'Use lower-case letters, numbers and _'),
    label: str(80).min(1), type: z.enum(['text', 'textarea', 'number', 'date', 'select', 'checkbox', 'phone', 'email', 'url']).default('text'),
    options: z.array(z.string()).default([]), position: z.number().int().default(0),
  }, { order: 'object, position, id' }));
  s.use(crud('/settings/custom-values', 'custom_values', { key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,40}$/), name: str(80).min(1), value: str(4000).default('') }, { order: 'name' }));
  s.use(crud('/settings/phone-numbers', 'phone_numbers', { number: str(30).min(5), name: str(80).default(''), forward_to: optStr(30), is_default: z.boolean().default(false) }));
  s.use(crud('/settings/domains', 'domains', { domain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a domain like www.example.com'), site_id: z.number().int().nullish() }));
  s.use(crud('/settings/webhooks', 'webhooks', { url: z.string().trim().regex(/^https?:\/\//), events: z.array(z.string()).default([]), active: z.boolean().default(true) }));

  r.use(s);

  // Tags are used everywhere, so any signed-in person can read and add them.
  r.use(crud('/tags', 'tags', { name: str(60).min(1) }, { order: 'name' }));
  r.get('/users', h(async (req, res) => {
    res.json({ items: (await query(`SELECT u.id, u.name, u.email FROM location_users lu JOIN users u ON u.id=lu.user_id WHERE lu.location_id=$1 ORDER BY u.name`, [loc(req)])).rows });
  }));

  return r;
}

export { requireAuth };
