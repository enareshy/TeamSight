import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, del, patch, put } from '../lib/api';
import { date, dateTime, money, name, time, ymd } from '../lib/format';
import { Badge, Copy, Drawer, Empty, Err, Field, Loading, Page, confirmed, useAction, useLoad } from '../components/ui';
import { ContactPicker, RecordForm, UserPicker, type FieldDef } from '../components/resource';

export const CAL_TABS = [{ to: '/calendars', label: 'Calendar view' }, { to: '/calendars/list', label: 'Appointment list' }, { to: '/calendars/settings', label: 'Calendar settings' }];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function BookDrawer({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const cals = useLoad<{ items: any[] }>('/calendars');
  const [cal, setCal] = useState(''); const [contact, setContact] = useState<number | null>(null); const [from, setFrom] = useState(ymd(new Date()));
  const slots = useLoad<any>(cal ? `/calendars/${cal}/slots?from=${from}&days=7` : null, [cal, from]);
  const [slot, setSlot] = useState(''); const [custom, setCustom] = useState(''); const [notes, setNotes] = useState('');
  const act = useAction();
  return (
    <Drawer title="Book an appointment" onClose={onClose}>
      <Err msg={act.error} />
      <Field label="Calendar"><select value={cal} onChange={(e) => setCal(e.target.value)}><option value="">Choose…</option>{cals.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Contact"><ContactPicker value={contact} onChange={setContact} /></Field>
      {cal && <Field label="Week starting"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>}
      {slots.data && Object.entries(slots.data.slots as Record<string, string[]>).map(([d, list]) => list.length > 0 && (
        <div key={d}><div className="faint" style={{ margin: '8px 0 4px' }}>{date(d)}</div><div className="row" style={{ gap: 4 }}>{list.map((s) => <button key={s} className={`btn small${slot === s ? ' primary' : ''}`} onClick={() => setSlot(s)}>{time(s)}</button>)}</div></div>))}
      <Field label="Or any time (books even if busy)"><input type="datetime-local" value={custom} onChange={(e) => { setCustom(e.target.value); setSlot(''); }} /></Field>
      <Field label="Notes"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <button className="btn primary" disabled={!cal || !contact || (!slot && !custom) || act.busy} onClick={() => act.run(async () => {
        await api('/appointments', { body: { calendar_id: Number(cal), contact_id: contact, start_at: slot || new Date(custom).toISOString(), notes, force: !slot } }); onDone();
      })}>Book</button>
    </Drawer>
  );
}

function ApptDrawer({ a, onClose, onDone }: { a: any; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  return (
    <Drawer title={a.title || a.calendar_name} onClose={onClose}>
      <Err msg={act.error} />
      <p><Badge value={a.status} /> {dateTime(a.start_at)} – {time(a.end_at)}</p>
      <p><Link to={`/contacts/${a.contact_id}`}>{name(a)}</Link> · {a.phone} · {a.email}</p>
      {a.notes && <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{a.notes}</p>}
      <Field label="Assigned to"><UserPicker value={a.assigned_to} onChange={(u) => act.run(async () => { await patch(`/appointments/${a.id}`, { assigned_to: u }); onDone(); })} /></Field>
      <div className="row">{['confirmed', 'showed', 'noshow', 'cancelled'].map((s) => <button key={s} className={`btn small${a.status === s ? ' primary' : ''}`} onClick={() => act.run(async () => { await patch(`/appointments/${a.id}`, { status: s }); onDone(); })}>{s === 'noshow' ? 'No-show' : s}</button>)}</div>
      <Field label="Move to"><input type="datetime-local" onChange={(e) => e.target.value && act.run(async () => { await patch(`/appointments/${a.id}`, { start_at: new Date(e.target.value).toISOString() }); onDone(); })} /></Field>
      <button className="btn danger" onClick={() => confirmed('Delete this appointment?') && act.run(async () => { await del(`/appointments/${a.id}`); onDone(); })}>Delete</button>
    </Drawer>
  );
}

export function CalendarView() {
  const [start, setStart] = useState(() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); d.setHours(0, 0, 0, 0); return d; });
  const end = new Date(start.getTime() + 7 * 86400000);
  const [cal, setCal] = useState('');
  const cals = useLoad<{ items: any[] }>('/calendars');
  const { data, reload } = useLoad<{ items: any[] }>(`/appointments?from=${start.toISOString()}&to=${end.toISOString()}${cal ? `&calendar=${cal}` : ''}`, [start.getTime(), cal]);
  const [booking, setBooking] = useState(false); const [open, setOpen] = useState<any>(null);
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86400000));
  return (
    <Page title="Calendars" tabs={CAL_TABS} actions={<button className="btn primary" onClick={() => setBooking(true)}>Book appointment</button>}>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn small" onClick={() => setStart(new Date(start.getTime() - 7 * 86400000))}>‹ Prev</button>
        <button className="btn small" onClick={() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); d.setHours(0, 0, 0, 0); setStart(d); }}>This week</button>
        <button className="btn small" onClick={() => setStart(new Date(start.getTime() + 7 * 86400000))}>Next ›</button>
        <strong className="grow">{date(start.toISOString())} – {date(new Date(end.getTime() - 1).toISOString())}</strong>
        <select style={{ width: 200 }} value={cal} onChange={(e) => setCal(e.target.value)}><option value="">All calendars</option>{cals.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>
      {cals.data && cals.data.items.length === 0 && <div className="notice">You have no calendars yet. <Link to="/calendars/settings">Create one</Link> to share a booking link.</div>}
      <div className="week">{days.map((d) => {
        const key = ymd(d);
        const items = (data?.items ?? []).filter((a) => ymd(new Date(a.start_at)) === key);
        return <div key={key} className={`day${key === ymd(new Date()) ? ' today' : ''}`}><strong>{d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</strong>
          {items.map((a) => <div key={a.id} className={`appt ${a.status}`} style={{ borderLeftColor: a.color }} onClick={() => setOpen(a)}>{time(a.start_at)} {name(a)}<div className="faint">{a.calendar_name}</div></div>)}</div>;
      })}</div>
      {booking && <BookDrawer onClose={() => setBooking(false)} onDone={() => { setBooking(false); reload(); }} />}
      {open && <ApptDrawer a={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload(); }} />}
    </Page>
  );
}

export function AppointmentList() {
  const [status, setStatus] = useState(''); const [when, setWhen] = useState('upcoming');
  const from = when === 'upcoming' ? new Date().toISOString() : new Date(Date.now() - 90 * 86400000).toISOString();
  const to = when === 'upcoming' ? '' : new Date().toISOString();
  const { data, reload } = useLoad<{ items: any[] }>(`/appointments?from=${from}${to ? `&to=${to}` : ''}${status ? `&status=${status}` : ''}`, [status, when]);
  const [open, setOpen] = useState<any>(null);
  return (
    <Page title="Calendars" tabs={CAL_TABS}>
      <div className="row" style={{ marginBottom: 10 }}>
        <select style={{ width: 160 }} value={when} onChange={(e) => setWhen(e.target.value)}><option value="upcoming">Upcoming</option><option value="past">Past 90 days</option></select>
        <select style={{ width: 160 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{['new', 'confirmed', 'showed', 'noshow', 'cancelled'].map((s) => <option key={s}>{s}</option>)}</select>
      </div>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No appointments.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>When</th><th>Contact</th><th>Calendar</th><th>Assigned</th><th>Status</th></tr></thead><tbody>
          {data.items.map((a) => <tr key={a.id} className="click" onClick={() => setOpen(a)}><td>{dateTime(a.start_at)}</td><td>{name(a)}</td><td>{a.calendar_name}</td><td>{a.assigned_name}</td><td><Badge value={a.status} /></td></tr>)}
        </tbody></table></div>)}
      {open && <ApptDrawer a={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload(); }} />}
    </Page>
  );
}

const calFields: FieldDef[] = [
  { key: 'name', label: 'Name', required: true }, { key: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'personal', label: '1:1 meetings' }, { value: 'round_robin', label: 'Round robin (shared by the team)' }, { value: 'collective', label: 'Collective (everyone attends)' }, { value: 'class', label: 'Group class' }, { value: 'service', label: 'Service booking' }] },
  { key: 'description', label: 'Description', type: 'textarea' }, { key: 'meeting_location', label: 'Where', placeholder: 'Office address, phone or video link' },
  { key: 'duration_min', label: 'Length (minutes)', type: 'number' }, { key: 'slot_interval_min', label: 'Start a slot every (minutes)', type: 'number' }, { key: 'buffer_min', label: 'Gap between meetings (minutes)', type: 'number' },
  { key: 'min_notice_hours', label: 'Minimum notice (hours)', type: 'number' }, { key: 'days_ahead', label: 'Bookable days ahead', type: 'number' }, { key: 'max_per_slot', label: 'Bookings per slot', type: 'number' },
  { key: 'color', label: 'Colour' }, { key: 'auto_confirm', label: 'Confirm bookings automatically', type: 'checkbox' }, { key: 'active', label: 'Open for booking', type: 'checkbox' },
];

function Availability({ value, onChange }: { value: Record<string, [string, string][]>; onChange: (v: Record<string, [string, string][]>) => void }) {
  return <div>{DAYS.map((d) => {
    const r = value[d] ?? [];
    return <div key={d} className="row" style={{ marginBottom: 6 }}>
      <label className="row" style={{ width: 90 }}><input type="checkbox" checked={r.length > 0} onChange={(e) => onChange({ ...value, [d]: e.target.checked ? [['09:00', '17:00']] : [] })} />{d}</label>
      {r.map(([a, b], i) => <span key={i} className="row"><input type="time" style={{ width: 120 }} value={a} onChange={(e) => onChange({ ...value, [d]: r.map((x, j) => (j === i ? [e.target.value, x[1]] : x)) as any })} />–
        <input type="time" style={{ width: 120 }} value={b} onChange={(e) => onChange({ ...value, [d]: r.map((x, j) => (j === i ? [x[0], e.target.value] : x)) as any })} /></span>)}
    </div>;
  })}</div>;
}

export function CalendarSettings() {
  const { data, reload } = useLoad<{ items: any[]; bookingBase: string }>('/calendars');
  const [edit, setEdit] = useState<any>(null);
  const [avail, setAvail] = useState<any>({}); const [team, setTeam] = useState<number[]>([]);
  const users = useLoad<{ items: any[] }>('/users');
  const blocked = useLoad<{ items: any[] }>('/blocked-slots');
  useEffect(() => { if (edit) { setAvail(edit.availability ?? {}); setTeam(edit.team_user_ids ?? []); } }, [edit]);
  return (
    <Page title="Calendars" tabs={CAL_TABS} actions={<button className="btn primary" onClick={() => setEdit({ kind: 'personal', duration_min: 30, slot_interval_min: 30, buffer_min: 0, min_notice_hours: 2, days_ahead: 30, max_per_slot: 1, color: '#7c6cf5', auto_confirm: true, active: true })}>New calendar</button>}>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No calendars yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Type</th><th>Length</th><th>Upcoming</th><th>Booking link</th><th /></tr></thead><tbody>
          {data.items.map((c) => <tr key={c.id}><td><span style={{ color: c.color }}>●</span> {c.name} {!c.active && <Badge value="off" />}</td><td>{c.kind.replace('_', ' ')}</td><td>{c.duration_min} min</td><td>{c.upcoming}</td>
            <td><div className="row"><Copy text={`${data.bookingBase}${c.slug}`} label="Copy link" /><a className="btn small" href={`/p/book/${c.slug}`} target="_blank" rel="noreferrer">Open</a></div></td>
            <td><button className="btn small" onClick={() => setEdit(c)}>Edit</button></td></tr>)}
        </tbody></table></div>)}
      <div className="card" style={{ marginTop: 14 }}>
        <h2>Blocked time</h2>
        <p className="muted">Holidays and time off. Nobody can book over these.</p>
        <BlockForm onDone={blocked.reload} cals={data?.items ?? []} />
        {blocked.data?.items.map((b) => <div key={b.id} className="row" style={{ padding: '4px 0' }}><span className="grow">{b.title}: {dateTime(b.start_at)} – {dateTime(b.end_at)}</span><button className="btn small ghost" onClick={async () => { await del(`/blocked-slots/${b.id}`); blocked.reload(); }}>Remove</button></div>)}
      </div>
      {edit && <Drawer title={edit.id ? 'Edit calendar' : 'New calendar'} onClose={() => setEdit(null)}>
        <RecordForm fields={calFields} initial={edit} onSave={async (f) => {
          const body = { ...Object.fromEntries(calFields.map((x) => [x.key, f[x.key]]).filter(([, v]) => v !== null && v !== undefined)), availability: avail, team_user_ids: team };
          if (edit.id) await patch(`/calendars/${edit.id}`, body); else await api('/calendars', { body });
          setEdit(null); reload();
        }} onDelete={edit.id ? async () => { await del(`/calendars/${edit.id}`); setEdit(null); reload(); } : undefined}>
          <Field label="Weekly hours (in the account's time zone)"><Availability value={avail} onChange={setAvail} /></Field>
          <Field label="Team members"><div className="row">{users.data?.items.map((u) => <label key={u.id} className="row"><input type="checkbox" checked={team.includes(u.id)} onChange={(e) => setTeam(e.target.checked ? [...team, u.id] : team.filter((x) => x !== u.id))} />{u.name || u.email}</label>)}</div></Field>
        </RecordForm>
      </Drawer>}
    </Page>
  );
}

function BlockForm({ onDone, cals }: { onDone: () => void; cals: any[] }) {
  const [f, setF] = useState({ title: 'Time off', start_at: '', end_at: '', calendar_id: '' });
  const act = useAction();
  return <div className="row" style={{ marginBottom: 8 }}>
    <input style={{ width: 140 }} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
    <input type="datetime-local" style={{ width: 210 }} value={f.start_at} onChange={(e) => setF({ ...f, start_at: e.target.value })} />
    <input type="datetime-local" style={{ width: 210 }} value={f.end_at} onChange={(e) => setF({ ...f, end_at: e.target.value })} />
    <select style={{ width: 170 }} value={f.calendar_id} onChange={(e) => setF({ ...f, calendar_id: e.target.value })}><option value="">All calendars</option>{cals.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
    <button className="btn small" disabled={!f.start_at || !f.end_at} onClick={() => act.run(async () => { await api('/blocked-slots', { body: { title: f.title, start_at: new Date(f.start_at).toISOString(), end_at: new Date(f.end_at).toISOString(), calendar_id: f.calendar_id ? Number(f.calendar_id) : null } }); onDone(); })}>Block</button>
    {act.error && <span className="badge bad">{act.error}</span>}
  </div>;
}

// ---- Opportunities -----------------------------------------------------------------

export const OPP_TABS = [{ to: '/opportunities', label: 'Opportunities' }, { to: '/opportunities/forecast', label: 'Forecast' }, { to: '/opportunities/pipelines', label: 'Pipelines' }];

function OppDrawer({ opp, pipelines, onClose, onDone }: { opp: any; pipelines: any[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>(opp);
  const act = useAction();
  const stages = pipelines.find((p) => p.id === Number(f.pipeline_id))?.stages ?? [];
  const save = () => act.run(async () => {
    const body = { pipeline_id: Number(f.pipeline_id), stage_id: Number(f.stage_id), contact_id: f.contact_id ?? null, name: f.name, value: Number(f.value || 0), status: f.status, source: f.source || null, assigned_to: f.assigned_to ?? null, lost_reason: f.lost_reason || null };
    if (opp.id) await patch(`/opportunities/${opp.id}`, body); else await api('/opportunities', { body });
    onDone();
  });
  return (
    <Drawer title={opp.id ? 'Edit opportunity' : 'New opportunity'} onClose={onClose}>
      <Err msg={act.error} />
      <Field label="Contact"><ContactPicker value={f.contact_id ?? null} onChange={(v) => setF({ ...f, contact_id: v })} /></Field>
      <Field label="Name"><input value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Pipeline"><select value={f.pipeline_id ?? ''} onChange={(e) => { const p = pipelines.find((x) => x.id === Number(e.target.value)); setF({ ...f, pipeline_id: e.target.value, stage_id: p?.stages[0]?.id }); }}>{pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Stage"><select value={f.stage_id ?? ''} onChange={(e) => setF({ ...f, stage_id: e.target.value })}>{stages.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Value"><input type="number" value={f.value ?? 0} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
        <Field label="Status"><select value={f.status ?? 'open'} onChange={(e) => setF({ ...f, status: e.target.value })}>{['open', 'won', 'lost', 'abandoned'].map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Source"><input value={f.source ?? ''} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
        <Field label="Owner"><UserPicker value={f.assigned_to} onChange={(v) => setF({ ...f, assigned_to: v })} /></Field>
      </div>
      {f.status === 'lost' && <Field label="Why was it lost?"><input value={f.lost_reason ?? ''} onChange={(e) => setF({ ...f, lost_reason: e.target.value })} /></Field>}
      <div className="row"><button className="btn primary" disabled={act.busy || !f.name} onClick={save}>Save</button>
        {opp.id && <button className="btn danger" onClick={() => confirmed('Delete this opportunity?') && act.run(async () => { await del(`/opportunities/${opp.id}`); onDone(); })}>Delete</button>}
        {opp.contact_id && <Link className="btn ghost" to={`/contacts/${opp.contact_id}`}>Open contact</Link>}</div>
    </Drawer>
  );
}

export function Opportunities() {
  const pipes = useLoad<{ items: any[] }>('/pipelines');
  const [sp] = useSearchParams();
  const [pid, setPid] = useState<number | null>(null);
  const [view, setView] = useState<'board' | 'list'>('board'); const [q, setQ] = useState(''); const [status, setStatus] = useState('open');
  const pipeline = pipes.data?.items.find((p) => p.id === pid) ?? pipes.data?.items[0];
  const { data, reload } = useLoad<{ items: any[] }>(pipeline ? `/opportunities?pipeline=${pipeline.id}&q=${encodeURIComponent(q)}${status ? `&status=${status}` : ''}` : null, [pipeline?.id, q, status]);
  const [edit, setEdit] = useState<any>(null); const [drag, setDrag] = useState<number | null>(null); const [over, setOver] = useState<number | null>(null);
  useEffect(() => {
    const c = sp.get('new'); const open = sp.get('open');
    if (pipeline && c) setEdit({ pipeline_id: pipeline.id, stage_id: pipeline.stages[0]?.id, contact_id: Number(c), status: 'open', value: 0, name: '' });
    if (open) api(`/opportunities?q=`).then((r) => { const o = r.items.find((x: any) => String(x.id) === open); if (o) setEdit(o); });
  }, [pipeline?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const byStage = useMemo(() => Object.fromEntries((pipeline?.stages ?? []).map((s: any) => [s.id, (data?.items ?? []).filter((o) => o.stage_id === s.id)])), [data, pipeline]);
  if (!pipes.data) return <Loading />;
  if (!pipeline) return <Page title="Opportunities" tabs={OPP_TABS}><Empty>Create a pipeline to start tracking deals. <Link to="/opportunities/pipelines">Create pipeline</Link></Empty></Page>;
  const move = async (oppId: number, stageId: number) => { await patch(`/opportunities/${oppId}`, { stage_id: stageId }); reload(); };
  return (
    <Page title="Opportunities" tabs={OPP_TABS} actions={<button className="btn primary" onClick={() => setEdit({ pipeline_id: pipeline.id, stage_id: pipeline.stages[0]?.id, status: 'open', value: 0, name: '' })}>Add opportunity</button>}>
      <div className="row" style={{ marginBottom: 12 }}>
        <select style={{ width: 200 }} value={pipeline.id} onChange={(e) => setPid(Number(e.target.value))}>{pipes.data.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select style={{ width: 140 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['open', 'won', 'lost', 'abandoned'].map((s) => <option key={s}>{s}</option>)}</select>
        <input className="grow" style={{ maxWidth: 280 }} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={`btn small${view === 'board' ? ' primary' : ''}`} onClick={() => setView('board')}>Board</button>
        <button className={`btn small${view === 'list' ? ' primary' : ''}`} onClick={() => setView('list')}>List</button>
      </div>
      {view === 'board' ? (
        <div className="board">{pipeline.stages.map((s: any) => {
          const items = byStage[s.id] ?? [];
          return <div key={s.id} className={`col${over === s.id ? ' drop' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(null)}
            onDrop={() => { if (drag) move(drag, s.id); setDrag(null); setOver(null); }}>
            <div className="col-head"><span>{s.name}</span><span className="faint">{items.length} · {money(items.reduce((t: number, o: any) => t + Number(o.value), 0))}</span></div>
            {items.map((o: any) => <div key={o.id} className="opp" draggable onDragStart={() => setDrag(o.id)} onClick={() => setEdit(o)}>
              <strong>{o.name}</strong><div className="faint">{name(o)}</div><div className="row"><span className="grow">{money(o.value)}</span>{o.status !== 'open' && <Badge value={o.status} />}</div></div>)}
          </div>;
        })}</div>
      ) : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Contact</th><th>Stage</th><th>Value</th><th>Status</th><th>Owner</th><th>Updated</th></tr></thead><tbody>
          {(data?.items ?? []).map((o) => <tr key={o.id} className="click" onClick={() => setEdit(o)}><td>{o.name}</td><td>{name(o)}</td><td>{o.stage_name}</td><td>{money(o.value)}</td><td><Badge value={o.status} /></td><td>{o.assigned_name}</td><td className="faint">{date(o.updated_at)}</td></tr>)}
        </tbody></table></div>
      )}
      {edit && <OppDrawer opp={edit} pipelines={pipes.data.items} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Page>
  );
}

export function Forecast() {
  const { data } = useLoad<{ items: any[] }>('/opportunities-forecast');
  const groups = useMemo(() => { const g: Record<string, any[]> = {}; for (const r of data?.items ?? []) (g[r.pipeline] ??= []).push(r); return g; }, [data]);
  return (
    <Page title="Opportunities" tabs={OPP_TABS}>
      <p className="muted">Open value in each stage, and a weighted estimate that counts later stages as more likely to close.</p>
      {!data ? <Loading /> : Object.entries(groups).map(([p, rows]) => (
        <div className="card" key={p}><h2>{p}</h2><div className="table-wrap"><table className="t"><thead><tr><th>Stage</th><th>Open deals</th><th>Value</th><th>Weighted</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.stage_id}><td>{r.stage}</td><td>{r.n}</td><td>{money(r.value)}</td><td>{money(r.weighted)}</td></tr>)}
          <tr><td><strong>Total</strong></td><td>{rows.reduce((s, r) => s + r.n, 0)}</td><td>{money(rows.reduce((s, r) => s + r.value, 0))}</td><td><strong>{money(rows.reduce((s, r) => s + r.weighted, 0))}</strong></td></tr>
        </tbody></table></div></div>))}
    </Page>
  );
}

export function Pipelines() {
  const { data, reload } = useLoad<{ items: any[] }>('/pipelines');
  const [edit, setEdit] = useState<any>(null);
  const act = useAction();
  return (
    <Page title="Opportunities" tabs={OPP_TABS} actions={<button className="btn primary" onClick={() => setEdit({ name: '', stages: [{ name: 'New' }, { name: 'Contacted' }, { name: 'Proposal' }] })}>New pipeline</button>}>
      {!data ? <Loading /> : data.items.map((p) => (
        <div className="card" key={p.id}><div className="row"><h2 className="grow">{p.name}</h2><button className="btn small" onClick={() => setEdit(p)}>Edit</button></div>
          <div className="row">{p.stages.map((s: any, i: number) => <span key={s.id} className="badge accent">{i + 1}. {s.name}</span>)}</div></div>))}
      {edit && <Drawer title={edit.id ? 'Edit pipeline' : 'New pipeline'} onClose={() => setEdit(null)}>
        <Err msg={act.error} />
        <Field label="Name"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        <Field label="Stages, in order">{edit.stages.map((s: any, i: number) => <div key={i} className="row" style={{ marginBottom: 6 }}>
          <input className="grow" value={s.name} onChange={(e) => setEdit({ ...edit, stages: edit.stages.map((x: any, j: number) => (j === i ? { ...x, name: e.target.value } : x)) })} />
          <button className="btn small" disabled={i === 0} onClick={() => { const st = [...edit.stages]; [st[i - 1], st[i]] = [st[i], st[i - 1]]; setEdit({ ...edit, stages: st }); }}>↑</button>
          <button className="btn small ghost" onClick={() => setEdit({ ...edit, stages: edit.stages.filter((_: any, j: number) => j !== i) })}>✕</button></div>)}
          <button className="btn small" onClick={() => setEdit({ ...edit, stages: [...edit.stages, { name: '' }] })}>+ Stage</button></Field>
        <div className="row"><button className="btn primary" disabled={act.busy} onClick={() => act.run(async () => {
          const body = { name: edit.name, stages: edit.stages.filter((s: any) => s.name.trim()).map((s: any) => ({ id: s.id, name: s.name })) };
          if (edit.id) await put(`/pipelines/${edit.id}`, body); else await api('/pipelines', { body }); setEdit(null); reload();
        })}>Save</button>
          {edit.id && <button className="btn danger" onClick={() => confirmed('Delete this pipeline and all its opportunities?') && act.run(async () => { await del(`/pipelines/${edit.id}`); setEdit(null); reload(); })}>Delete</button>}</div>
      </Drawer>}
    </Page>
  );
}
