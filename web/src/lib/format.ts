let currency = 'INR';
let tz = 'Asia/Kolkata';
export function setLocale(c: string, t: string) { currency = c || 'INR'; tz = t || 'Asia/Kolkata'; }
export const timezone = () => tz;

export function money(n: number | string | null | undefined) {
  const v = Number(n ?? 0);
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(v); } catch { return `${currency} ${v.toFixed(2)}`; }
}
export const dateTime = (s?: string | null) => (s ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s)) : '');
export const date = (s?: string | null) => (s ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, dateStyle: 'medium' }).format(new Date(s.length === 10 ? `${s}T12:00:00Z` : s)) : '');
export const time = (s?: string | null) => (s ? new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(s)) : '');
export const name = (c: { first_name?: string | null; last_name?: string | null; email?: string | null; phone?: string | null }) =>
  `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim() || c.email || c.phone || 'Unnamed contact';
export function ago(s?: string | null) {
  if (!s) return '';
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}d ago`;
  return date(s);
}
/** YYYY-MM-DD for a Date in the account time zone. */
export const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
