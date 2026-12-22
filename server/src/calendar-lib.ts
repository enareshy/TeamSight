import { one, query } from './db.js';
import { logActivity } from './contacts-lib.js';
import { emit } from './automation.js';
import { notifyTeam, sendMessage } from './messaging.js';
import { HttpError, publicOrigin, token } from './util.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const DEFAULT_AVAILABILITY = Object.fromEntries(DAYS.map((d) => [d, ['sun', 'sat'].includes(d) ? [] : [['09:00', '17:00']]]));

/** Offset in ms of `tz` from UTC at instant `utcMs`. */
function tzOffset(utcMs: number, tz: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - utcMs;
}

/** Local wall time (YYYY-MM-DD, HH:MM) in `tz` to a UTC Date. */
export function zoned(date: string, time: string, tz: string) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - tzOffset(guess, tz);
  return new Date(guess - tzOffset(first, tz));
}

export function localDate(d: Date, tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function localDay(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** Free start times for a calendar between `from` (YYYY-MM-DD) and `days` days later. */
export async function freeSlots(calendarId: number, from: string, days = 7) {
  const cal = await one('SELECT k.*, l.timezone FROM calendars k JOIN locations l ON l.id=k.location_id WHERE k.id=$1', [calendarId]);
  if (!cal || !cal.active) throw new HttpError(404, 'This calendar is not open for booking.');
  const tz = cal.timezone as string;
  const avail = Object.keys(cal.availability ?? {}).length ? cal.availability : DEFAULT_AVAILABILITY;
  const start = zoned(from, '00:00', tz);
  const end = new Date(start.getTime() + days * 86_400_000);
  const busy = (await query(`SELECT start_at, end_at FROM appointments WHERE calendar_id=$1 AND status NOT IN ('cancelled') AND end_at > $2 AND start_at < $3
                             UNION ALL SELECT start_at, end_at FROM blocked_slots WHERE (calendar_id=$1 OR calendar_id IS NULL) AND location_id=$4 AND end_at > $2 AND start_at < $3`,
    [calendarId, start, end, cal.location_id])).rows.map((b) => [new Date(b.start_at).getTime(), new Date(b.end_at).getTime()]);
  const earliest = Date.now() + cal.min_notice_hours * 3_600_000;
  const latest = Date.now() + cal.days_ahead * 86_400_000;
  const dur = cal.duration_min * 60_000; const step = cal.slot_interval_min * 60_000; const buf = cal.buffer_min * 60_000;
  const out: Record<string, string[]> = {};
  for (let i = 0; i < days; i++) {
    const date = localDate(new Date(start.getTime() + i * 86_400_000 + 12 * 3_600_000), tz);
    const ranges: [string, string][] = avail[localDay(date)] ?? [];
    const list: string[] = [];
    for (const [a, b] of ranges) {
      for (let t = zoned(date, a, tz).getTime(); t + dur <= zoned(date, b, tz).getTime(); t += step) {
        if (t < earliest || t > latest) continue;
        const overlapping = busy.filter(([s, e]) => t < e + buf && t + dur + buf > s).length;
        if (overlapping >= cal.max_per_slot) continue;
        list.push(new Date(t).toISOString());
      }
    }
    out[date] = list;
  }
  return { calendar: cal, timezone: tz, slots: out };
}

/** Books a slot after checking it is still free; picks a team member for round-robin calendars. */
export async function book(calendarId: number, startIso: string, contactId: number, opts: { source?: string; notes?: string; title?: string; skipCheck?: boolean; assignedTo?: number | null } = {}) {
  const cal = await one('SELECT * FROM calendars WHERE id=$1', [calendarId]);
  if (!cal) throw new HttpError(404, 'Calendar not found.');
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) throw new HttpError(400, 'Pick a valid time.');
  if (!opts.skipCheck) {
    const { slots, timezone } = await freeSlots(calendarId, localDate(start, (await one('SELECT timezone FROM locations WHERE id=$1', [cal.location_id])).timezone), 1);
    const all = Object.values(slots).flat();
    if (!all.includes(start.toISOString())) throw new HttpError(409, `That time was just taken or is not open (${timezone}). Please pick another.`);
  }
  let assigned = opts.assignedTo ?? null;
  if (!assigned && cal.team_user_ids?.length) {
    assigned = cal.kind === 'round_robin' ? cal.team_user_ids[cal.rr_next % cal.team_user_ids.length] : cal.team_user_ids[0];
    if (cal.kind === 'round_robin') await query('UPDATE calendars SET rr_next = rr_next + 1 WHERE id=$1', [cal.id]);
  }
  const end = new Date(start.getTime() + cal.duration_min * 60_000);
  const appt = (await query(`INSERT INTO appointments(location_id, calendar_id, contact_id, title, start_at, end_at, status, assigned_to, notes, source, manage_token)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [cal.location_id, cal.id, contactId, opts.title ?? cal.name, start, end, cal.auto_confirm ? 'confirmed' : 'new', assigned, opts.notes ?? '', opts.source ?? 'app', token(12)])).rows[0];
  await logActivity(cal.location_id, contactId, 'appointment', `Booked ${cal.name} for ${start.toISOString()}`, { appointmentId: appt.id });
  await notifyTeam(cal.location_id, 'New appointment', `${cal.name} booked`, `/calendars?appointment=${appt.id}`, assigned);
  if (opts.source === 'booking_page') {
    await sendMessage({ locationId: cal.location_id, contactId, channel: 'email', subject: `Your ${cal.name} is booked`,
      body: `Hi {{contact.first_name}},\n\nYou're booked for ${cal.name}. To reschedule or cancel: ${publicOrigin()}/p/appointment/${appt.manage_token}\n\n{{location.name}}`, source: 'calendar' }).catch(() => {});
  }
  await emit(cal.location_id, 'appointment_booked', contactId, { calendar_id: cal.id, appointment_id: appt.id });
  return appt;
}
