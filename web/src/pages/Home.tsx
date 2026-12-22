import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { dateTime, money, name } from '../lib/format';
import { Badge, Bars, Empty, Err, Field, Loading, Modal, Page, useAction, useLoad } from '../components/ui';

export function Launchpad() {
  const { data } = useLoad<{ steps: { key: string; label: string; done: boolean; path: string }[]; done: number }>('/launchpad');
  const { me } = useSession();
  if (!data) return <Loading />;
  return (
    <Page title="Launchpad">
      <div className="card">
        <h2>Set up {me?.location.name}</h2>
        <p className="muted">{data.done} of {data.steps.length} steps done.</p>
        <div className="progress" style={{ marginBottom: 16 }}><div style={{ width: `${(data.done / data.steps.length) * 100}%` }} /></div>
        {data.steps.map((s) => (
          <div key={s.key} className="row" style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
            <span style={{ width: 24 }}>{s.done ? '✅' : '⬜'}</span>
            <span className="grow">{s.label}</span>
            <Link className="btn small" to={s.path}>{s.done ? 'Review' : 'Start'}</Link>
          </div>
        ))}
      </div>
      <div className="card">
        <h2>BusinessView</h2>
        <p className="muted">Your BusinessView desk is one click away in the sidebar. Connect it under Settings so BusinessView can read your TeamSight contacts and pipeline.</p>
        <div className="row"><a className="btn" href={me?.businessViewUrl} target="_blank" rel="noreferrer">Open BusinessView</a><Link className="btn" to="/settings/businessview">Connect</Link></div>
      </div>
    </Page>
  );
}

export function Dashboard() {
  const [days, setDays] = useState(30);
  const [pipeline, setPipeline] = useState('');
  const pipes = useLoad<{ items: { id: number; name: string }[] }>('/pipelines');
  const { data, error } = useLoad<any>(`/dashboard?days=${days}${pipeline ? `&pipeline=${pipeline}` : ''}`, [days, pipeline]);
  return (
    <Page title="Dashboard" actions={<>
      <select value={pipeline} onChange={(e) => setPipeline(e.target.value)} style={{ width: 180 }}><option value="">All pipelines</option>{pipes.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 150 }}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select>
    </>}>
      <Err msg={error} />
      {!data ? <Loading /> : <>
        <div className="grid4" style={{ marginBottom: 14 }}>
          <div className="card"><div className="faint">New contacts</div><div className="stat">{data.contacts.new}</div><div className="faint">{data.contacts.total} in total</div></div>
          <div className="card"><div className="faint">Conversion rate</div><div className="stat">{data.conversionRate}%</div><div className="faint">Won revenue {money(data.wonRevenue)}</div></div>
          <div className="card"><div className="faint">Collected</div><div className="stat">{money(data.money.collected)}</div><div className="faint">{money(data.money.outstanding)} outstanding</div></div>
          <div className="card"><div className="faint">Needs you</div><div className="stat">{data.unreadConversations + data.tasks.overdue}</div><div className="faint">{data.unreadConversations} unread · {data.tasks.overdue} overdue tasks</div></div>
        </div>
        <div className="grid2">
          <div className="card"><h2>Opportunity status</h2>
            {data.opportunityStatus.length === 0 ? <Empty>No opportunities in this period.</Empty> : <Bars rows={data.opportunityStatus.map((s: any) => ({ label: s.status, value: s.n, text: `${s.n} · ${money(s.value)}` }))} />}
          </div>
          <div className="card"><h2>Stages (open)</h2>
            {data.stages.length === 0 ? <Empty>No pipeline yet.</Empty> : <Bars rows={data.stages.map((s: any) => ({ label: s.name, value: s.n, text: `${s.n} · ${money(s.value)}` }))} />}
          </div>
          <div className="card"><h2>Lead sources</h2>
            {data.sources.length === 0 ? <Empty>No new contacts in this period.</Empty> : <Bars rows={data.sources.map((s: any) => ({ label: s.source, value: s.n }))} />}
          </div>
          <div className="card"><h2>Upcoming appointments</h2>
            {data.upcoming.length === 0 ? <Empty>Nothing booked yet.</Empty> : data.upcoming.map((a: any) => (
              <div key={a.id} className="row" style={{ padding: '6px 0' }}><span className="grow">{a.title} · {name(a)}</span><span className="faint">{dateTime(a.start_at)}</span></div>))}
          </div>
        </div>
      </>}
    </Page>
  );
}

export function MobileApp() {
  const { me } = useSession();
  return (
    <Page title="Mobile App">
      <div className="card">
        <h2>Use TeamSight on your phone</h2>
        <p className="muted">TeamSight works in your phone's browser. Open the address below on your phone and add it to your home screen for an app-like icon.</p>
        <p className="mono">{window.location.origin}</p>
        <p className="faint">A store app with push notifications is not built yet. Notifications appear in the bell at the top of every page.</p>
        <p className="faint">Signed in as {me?.user.email}.</p>
      </div>
    </Page>
  );
}

/** A sidebar link set to open inside TeamSight. */
export function AppLink() {
  const { id } = useParams();
  const { me } = useSession();
  const link = me?.menuLinks.find((l) => String(l.id) === id);
  if (!link) return <Empty>This link is not available.</Empty>;
  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}><h1 className="grow">{link.name}</h1><a className="btn small" href={link.url} target="_blank" rel="noreferrer">Open in a new tab</a></div>
      <p className="faint">If the page stays blank, that site does not allow being shown inside other apps. Use "Open in a new tab".</p>
      <iframe title={link.name} src={link.url} style={{ width: '100%', height: '78vh', border: '1px solid var(--line)', borderRadius: 12, background: '#fff' }} />
    </div>
  );
}

export function Agency() {
  const { data, reload, error } = useLoad<{ items: any[] }>('/agency/locations');
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: '', email: '', phone: '' });
  const { refresh } = useSession();
  const act = useAction();
  return (
    <Page title="Sub-accounts" actions={<button className="btn primary" onClick={() => setAdding(true)}>New sub-account</button>}>
      <Err msg={error} />
      <p className="muted">Each sub-account is a separate business with its own contacts, calendars, pipeline and settings. Agency admins see all of them.</p>
      {!data ? <Loading /> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>City</th><th>Contacts</th><th>Users</th><th /></tr></thead><tbody>
          {data.items.map((l) => <tr key={l.id}><td>{l.name}</td><td>{l.city}</td><td>{l.contacts}</td><td>{l.users}</td>
            <td><button className="btn small" onClick={async () => { await api('/switch-location', { body: { locationId: l.id } }); await refresh(); window.location.assign('/dashboard'); }}>Switch to</button></td></tr>)}
        </tbody></table></div>
      )}
      {adding && <Modal title="New sub-account" onClose={() => setAdding(false)}>
        <form onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api('/agency/locations', { body: f }); setAdding(false); reload(); await refresh(); }, 'Sub-account created'); }}>
          <Err msg={act.error} />
          <Field label="Business name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
          <Field label="Email"><input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <button className="btn primary" disabled={act.busy}>Create</button>
        </form>
      </Modal>}
    </Page>
  );
}

export { Badge };
