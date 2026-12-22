import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const token = (bytes = 18) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function slugify(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
}

/** A slug that is very unlikely to clash: readable part plus a short random tail. */
export const uniqueSlug = (s: string) => `${slugify(s).slice(0, 40)}-${randomBytes(3).toString('hex')}`;

export function publicOrigin() {
  return (process.env.PUBLIC_ORIGIN ?? 'http://localhost:5174').replace(/\/$/, '');
}

export function businessViewUrl() {
  return (process.env.BUSINESSVIEW_URL ?? 'http://localhost:5173').replace(/\/$/, '');
}

export function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// ---- Secrets at rest (integration keys, per-account AI keys) -------------------

function key() {
  const base = process.env.SECRETS_KEY || `ts:${process.env.JWT_SECRET ?? 'dev'}`;
  return scryptSync(base, 'teamsight-secrets', 32);
}

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function decrypt(blob: string) {
  const [iv, tag, data] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

// ---- Merge fields: {{contact.first_name}}, {{location.name}}, {{custom_values.key}} ----

export function merge(text: string, ctx: Record<string, Record<string, unknown> | undefined>) {
  return text.replace(/\{\{\s*([a-z_]+)\.([a-z0-9_]+)\s*\}\}/gi, (_m, obj: string, field: string) => {
    const v = ctx[obj.toLowerCase()]?.[field];
    return v === undefined || v === null ? '' : String(v);
  });
}

export function money(n: number, currency = 'INR') {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}
