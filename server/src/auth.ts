import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { one, query } from './db.js';
import { HttpError } from './util.js';

export const COOKIE = 'ts_session';
const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

/** Areas of the app a user can be allowed into. Admins always get all of them. */
export const MODULES = [
  'dashboard', 'conversations', 'calendars', 'contacts', 'opportunities', 'payments', 'ai', 'marketing',
  'automation', 'sites', 'memberships', 'media', 'reputation', 'reporting', 'settings',
] as const;
export type Module = (typeof MODULES)[number];

export interface Session {
  userId: number;
  locationId: number;
  role: 'admin' | 'user';
  permissions: Record<string, boolean>;
  onlyAssigned: boolean;
  agencyAdmin: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { session?: Session }
  }
}

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  if (process.env.NODE_ENV === 'production' && s === 'change-me-in-production') throw new Error('Set a real JWT_SECRET in production');
  return s;
}

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `${salt.toString('base64')}:${key.toString('base64')}`;
}

export async function checkPassword(pw: string, stored: string) {
  const [s, k] = stored.split(':');
  if (!s || !k) return false;
  const key = await scrypt(pw, Buffer.from(s, 'base64'), 64);
  const want = Buffer.from(k, 'base64');
  return want.length === key.length && timingSafeEqual(want, key);
}

export function validPassword(pw: string) {
  if (pw.length < 8) throw new HttpError(400, 'Use at least 8 characters for the password.');
}

export function setSession(res: Response, s: { userId: number; locationId: number }) {
  const t = jwt.sign(s, secret(), { expiresIn: '30d' });
  res.cookie(COOKIE, t, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 30 * 86400_000, path: '/',
  });
}

export function allowed(s: Session, m: Module) {
  if (s.role === 'admin') return true;
  if (m === 'settings') return s.permissions.settings === true;
  return s.permissions[m] !== false;
}

/** Loads the signed-in person's role in the sub-account from the cookie; 401 when missing or stale. */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const raw = req.cookies?.[COOKIE];
    if (!raw) throw new HttpError(401, 'Please sign in.');
    let p: { userId: number; locationId: number };
    try { p = jwt.verify(raw, secret()) as typeof p; } catch { throw new HttpError(401, 'Your session has ended. Please sign in again.'); }
    const m = await one(
      `SELECT lu.role, lu.permissions, lu.only_assigned,
              EXISTS (SELECT 1 FROM agency_users au JOIN locations l ON l.agency_id = au.agency_id
                      WHERE l.id = lu.location_id AND au.user_id = lu.user_id AND au.role = 'admin') AS agency_admin
         FROM location_users lu WHERE lu.user_id = $1 AND lu.location_id = $2`, [p.userId, p.locationId]);
    if (!m) throw new HttpError(401, 'You no longer have access to this account.');
    req.session = { userId: p.userId, locationId: p.locationId, role: m.role, permissions: m.permissions ?? {}, onlyAssigned: m.only_assigned, agencyAdmin: m.agency_admin };
    next();
  } catch (e) { next(e); }
}

/** Route guard for one area of the app. */
export const gate = (m: Module) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.session || !allowed(req.session, m)) return next(new HttpError(403, 'Your role does not open this area. Ask an admin of this account.'));
  next();
};

export const adminOnly = (req: Request, _res: Response, next: NextFunction) => {
  if (req.session?.role !== 'admin') return next(new HttpError(403, 'Only admins of this account can do that.'));
  next();
};

export async function audit(req: Request, action: string, entity: string, entityId?: number | null, detail: Record<string, unknown> = {}) {
  await query('INSERT INTO audit_logs(location_id, user_id, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5,$6)',
    [req.session?.locationId ?? null, req.session?.userId ?? null, action, entity, entityId ?? null, JSON.stringify(detail)]);
}
