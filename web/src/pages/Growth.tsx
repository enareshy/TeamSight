import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, del, patch, put } from '../lib/api';
import { ago, dateTime, money, name } from '../lib/format';
import { Badge, Bars, Copy, Drawer, Empty, Err, Field, Loading, Page, confirmed, toast, useAction, useLoad } from '../components/ui';
import { ContactPicker, RecordForm, Resource } from '../components/resource';
import { ContentAI } from './Marketing';

// ---- Memberships ---------------------------------------------------------------------
export const MEM_TABS = [{ to: '/memberships', label: 'Client portal' }, { to: '/memberships/courses', label: 'Courses' }, { to: '/memberships/communities', label: 'Communities' }];

export function Portal() {
  const { data } = useLoad<any>('/portal');
  return (
    <Page title="Memberships" tabs={MEM_TABS}>
      <p className="muted">Everyone with access to a course. Each person gets a private link that opens their courses; no password needed.</p>
      {!data ? <Loading /> : data.members.length === 0 ? <Empty>Nobody has access yet. Open a course and add members.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Member</th><th>Email</th><th>Courses</th><th>Since</th></tr></thead><tbody>
          {data.members.map((m: any) => <tr key={m.id}><td><Link to={`/contacts/${m.id}`}>{name(m)}</Link></td><td>{m.email}</td><td>{m.courses}</td><td className="faint">{ago(m.since)}</td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function Courses() {
  const nav = useNavigate();
  return (
    <Page title="Memberships" tabs={MEM_TABS}>
      <Resource endpoint="/courses" noun="course" columns={[{ key: 'title', label: 'Title' }, { key: 'published', label: 'Status', render: (r) => <Badge value={r.published ? 'published' : 'draft'} /> }, { key: 'price', label: 'Price', render: (r) => (r.price ? money(r.price) : 'Free') }]}
        fields={[{ key: 'title', label: 'Title', required: true }, { key: 'description', label: 'Description', type: 'textarea' }, { key: 'cover_url', label: 'Cover image URL' }, { key: 'price', label: 'Price', type: 'number' }, { key: 'certificate', label: 'Show a certificate when finished', type: 'checkbox' }, { key: 'published', label: 'Published', type: 'checkbox' }]}
        rowActions={(r) => <button className="btn small" onClick={() => nav(`/memberships/courses/${r.id}`)}>Lessons & members</button>} />
    </Page>
  );
}

export function CourseDetail() {
  const { id } = useParams();
  const course = useLoad<any>(`/courses/${id}`, [id]);
  const lessons = useLoad<{ items: any[] }>(`/courses/${id}/lessons`, [id]);
  const members = useLoad<{ items: any[] }>(`/courses/${id}/members`, [id]);
  const [edit, setEdit] = useState<any>(null); const [who, setWho] = useState<number | null>(null);
  const act = useAction();
  if (!course.data) return <Loading />;
  return (
    <Page title={course.data.title} tabs={MEM_TABS} actions={<Badge value={course.data.published ? 'published' : 'draft'} />}>
      <Err msg={act.error} />
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card"><div className="row"><h2 className="grow">Lessons</h2><button className="btn small" onClick={() => setEdit({ module: 'Module 1', title: '', body: '', video_url: '', position: lessons.data?.items.length ?? 0 })}>+ Lesson</button></div>
          {lessons.data?.items.length === 0 && <p className="faint">No lessons yet.</p>}
          {lessons.data?.items.map((l) => <div key={l.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}><span className="faint" style={{ width: 90 }}>{l.module}</span><span className="grow">{l.title}</span><button className="btn small" onClick={() => setEdit(l)}>Edit</button></div>)}
        </div>
        <div className="card"><h2>Members</h2>
          <div className="row"><div className="grow"><ContactPicker value={who} onChange={setWho} /></div>
            <button className="btn small" disabled={!who} onClick={() => act.run(async () => { await api(`/courses/${id}/members`, { body: { contactId: who } }); setWho(null); members.reload(); }, 'Access given and emailed')}>Give access</button></div>
          {members.data?.items.map((m) => <div key={m.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}><span className="grow">{name(m)} <span className="faint">{m.done}/{m.total} lessons</span></span>
            <Copy text={m.link} label="Copy link" /><button className="btn small ghost" onClick={() => confirmed('Remove access?') && act.run(async () => { await del(`/course-access/${m.id}`); members.reload(); })}>Remove</button></div>)}
        </div>
      </div>
      {edit && <Drawer title={edit.id ? 'Edit lesson' : 'New lesson'} onClose={() => setEdit(null)}>
        <RecordForm fields={[{ key: 'module', label: 'Module' }, { key: 'title', label: 'Title', required: true }, { key: 'video_url', label: 'Video embed URL' }, { key: 'body', label: 'Lesson text', type: 'textarea' }, { key: 'position', label: 'Order', type: 'number' }]}
          initial={edit} onSave={async (f) => { const b = { module: f.module, title: f.title, video_url: f.video_url || null, body: f.body ?? '', position: Number(f.position ?? 0) }; if (edit.id) await put(`/lessons/${edit.id}`, b); else await api(`/courses/${id}/lessons`, { body: b }); setEdit(null); lessons.reload(); }}
          onDelete={edit.id ? async () => { await del(`/lessons/${edit.id}`); setEdit(null); lessons.reload(); } : undefined} />
      </Drawer>}
    </Page>
  );
}

export function Communities() {
  const { data, reload } = useLoad<{ items: any[] }>('/communities');
  const [cid, setCid] = useState<number | null>(null); const [channel, setChannel] = useState('general'); const [body, setBody] = useState('');
  const current = data?.items.find((c) => c.id === cid) ?? data?.items[0];
  const posts = useLoad<{ items: any[] }>(current ? `/communities/${current.id}/posts` : null, [current?.id]);
  const act = useAction();
  return (
    <Page title="Memberships" tabs={MEM_TABS} actions={<button className="btn primary" onClick={() => act.run(async () => { const n = window.prompt('Community name'); if (!n) return; const r = await api('/communities', { body: { name: n } }); await reload(); setCid(r.id); })}>New community</button>}>
      <Err msg={act.error} />
      <div className="notice">Communities are a discussion space your team posts in. Member logins for customers to post are not built yet.</div>
      {!data ? <Loading /> : !current ? <Empty>No communities yet.</Empty> : <div className="builder">
        <div className="card">{data.items.map((c) => <button key={c.id} className={`btn small${c.id === current.id ? ' primary' : ' ghost'}`} style={{ width: '100%', marginBottom: 4 }} onClick={() => setCid(c.id)}>{c.name}</button>)}
          <h3 style={{ marginTop: 12 }}>Channels</h3>{current.channels.map((ch: string) => <button key={ch} className={`btn small${ch === channel ? ' primary' : ' ghost'}`} style={{ marginRight: 4 }} onClick={() => setChannel(ch)}># {ch}</button>)}
          <button className="btn small" style={{ marginTop: 6 }} onClick={async () => { const n = window.prompt('Channel name'); if (n) { await patch(`/communities/${current.id}`, { channels: [...current.channels, n] }); reload(); } }}>+ Channel</button></div>
        <div>
          <div className="card"><textarea placeholder={`Post in #${channel}`} value={body} onChange={(e) => setBody(e.target.value)} /><button className="btn primary" style={{ marginTop: 8 }} disabled={!body.trim()} onClick={() => act.run(async () => { await api(`/communities/${current.id}/posts`, { body: { body, channel } }); setBody(''); posts.reload(); })}>Post</button></div>
          {posts.data?.items.filter((p) => p.channel === channel && !p.parent_id).map((p) => <div key={p.id} className="card">
            <div className="row"><strong className="grow">{p.author_name}{p.pinned && ' 📌'}</strong><span className="faint">{ago(p.created_at)}</span></div>
            <p style={{ whiteSpace: 'pre-wrap' }}>{p.body}</p>
            <div className="row"><button className="btn small ghost" onClick={async () => { await patch(`/community-posts/${p.id}`, { like: true }); posts.reload(); }}>♥ {p.likes}</button>
              <button className="btn small ghost" onClick={async () => { await patch(`/community-posts/${p.id}`, { pinned: !p.pinned }); posts.reload(); }}>{p.pinned ? 'Unpin' : 'Pin'}</button>
              <button className="btn small ghost" onClick={async () => { const t = window.prompt('Reply'); if (t) { await api(`/communities/${current.id}/posts`, { body: { body: t, channel, parent_id: p.id } }); posts.reload(); } }}>Reply</button>
              <button className="btn small ghost" onClick={async () => { if (confirmed('Delete this post?')) { await del(`/community-posts/${p.id}`); posts.reload(); } }}>Delete</button></div>
            {posts.data?.items.filter((r) => r.parent_id === p.id).map((r) => <div key={r.id} style={{ marginLeft: 20, marginTop: 6 }} className="faint"><strong>{r.author_name}:</strong> {r.body}</div>)}
          </div>)}
        </div></div>}
    </Page>
  );
}

// ---- Media ------------------------------------------------------------------------------
export function Media() {
  const [folder, setFolder] = useState('');
  const { data, reload } = useLoad<{ items: any[] }>('/media');
  const act = useAction();
  const folders = [...new Set((data?.items ?? []).map((m) => m.folder).filter(Boolean))];
  const items = (data?.items ?? []).filter((m) => !folder || m.folder === folder);
  const upload = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      const b64 = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.readAsDataURL(f); });
      await api('/media', { body: { name: f.name, mime: f.type || 'application/octet-stream', data: b64, folder } });
    }
    reload();
  };
  return (
    <Page title="Media Storage" actions={<label className="btn primary">Upload<input type="file" multiple hidden onChange={(e) => act.run(() => upload(e.target.files), 'Uploaded')} /></label>}>
      <Err msg={act.error} />
      <div className="row" style={{ marginBottom: 12 }}>
        <button className={`btn small${!folder ? ' primary' : ''}`} onClick={() => setFolder('')}>All files</button>
        {folders.map((f) => <button key={f} className={`btn small${folder === f ? ' primary' : ''}`} onClick={() => setFolder(f)}>📁 {f}</button>)}
        <button className="btn small ghost" onClick={() => { const n = window.prompt('New folder name (files you upload next go in it)'); if (n) setFolder(n); }}>+ Folder</button>
      </div>
      {!data ? <Loading /> : items.length === 0 ? <Empty>No files{folder ? ` in ${folder}` : ''} yet. Files up to 8 MB.</Empty> : (
        <div className="grid4">{items.map((m) => <div key={m.id} className="card" style={{ padding: 10 }}>
          {m.mime.startsWith('image/') ? <img src={m.url} alt={m.name} style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 8 }} /> : <div className="empty" style={{ padding: 30 }}>📄</div>}
          <div style={{ fontWeight: 700, wordBreak: 'break-all' }}>{m.name}</div><div className="faint">{Math.round(m.size / 1024)} KB · {ago(m.created_at)}</div>
          <div className="row" style={{ marginTop: 6 }}><Copy text={m.url} label="Copy URL" /><button className="btn small ghost" onClick={async () => { if (confirmed('Delete this file?')) { await del(`/media/${m.id}`); reload(); } }}>Delete</button></div>
        </div>)}</div>)}
    </Page>
  );
}

// ---- Reputation -----------------------------------------------------------------------------
export const REP_TABS = [{ to: '/reputation', label: 'Overview' }, { to: '/reputation/requests', label: 'Requests' }, { to: '/reputation/reviews', label: 'Reviews' }, { to: '/reputation/widgets', label: 'Widgets' }];

export function ReputationOverview() {
  const { data } = useLoad<any>('/reputation/overview');
  return (
    <Page title="Reputation" tabs={REP_TABS}>
      {!data ? <Loading /> : <>
        <div className="grid4" style={{ marginBottom: 14 }}>
          <div className="card"><div className="faint">Average rating</div><div className="stat">{data.average || '—'} ★</div></div>
          <div className="card"><div className="faint">Reviews</div><div className="stat">{data.reviews}</div></div>
          <div className="card"><div className="faint">Waiting for a reply</div><div className="stat">{data.unanswered}</div></div>
          <div className="card"><div className="faint">Requests sent / opened</div><div className="stat">{data.requests.sent} / {data.requests.clicked}</div></div>
        </div>
        <div className="card"><h2>Ratings</h2><Bars rows={[5, 4, 3, 2, 1].map((n) => ({ label: `${n} ★`, value: data.distribution.find((d: any) => d.rating === n)?.n ?? 0 }))} /></div>
        {!data.googleReviewUrl && <div className="notice">Add your Google review link under <Link to="/settings/business">Settings › Business profile</Link>. Happy customers (4–5 stars) are sent there; others leave private feedback with you.</div>}
      </>}
    </Page>
  );
}

export function ReviewRequests() {
  const { data, reload } = useLoad<{ items: any[] }>('/review-requests');
  const [ids, setIds] = useState<number[]>([]); const [pick, setPick] = useState<number | null>(null); const [channel, setChannel] = useState('sms');
  const act = useAction();
  return (
    <Page title="Reputation" tabs={REP_TABS}>
      <div className="card"><h2>Ask for a review</h2><Err msg={act.error} />
        <div className="row"><div className="grow"><ContactPicker value={pick} onChange={(v) => { if (v && !ids.includes(v)) setIds([...ids, v]); setPick(null); }} /></div>
          <select style={{ width: 130 }} value={channel} onChange={(e) => setChannel(e.target.value)}><option>sms</option><option>email</option><option>whatsapp</option></select>
          <button className="btn primary" disabled={!ids.length || act.busy} onClick={() => act.run(async () => { const r = await api('/review-requests', { body: { contactIds: ids, channel } }); setIds([]); reload(); toast(`Sent ${r.sent}`); })}>Send to {ids.length}</button></div>
        <p className="faint">To send automatically after a paid invoice, use the "Review request after payment" workflow recipe.</p></div>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No requests sent yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Contact</th><th>Channel</th><th>Sent</th><th>Opened</th><th>Rating</th></tr></thead><tbody>
          {data.items.map((r) => <tr key={r.id}><td>{name(r)}</td><td>{r.channel}</td><td className="faint">{dateTime(r.created_at)}</td><td>{r.clicked_at ? '✓' : ''}</td><td>{r.rating ? `${r.rating} ★` : ''}</td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function Reviews() {
  const [reply, setReply] = useState<any>(null); const [text, setText] = useState(''); const act = useAction();
  const [k, setK] = useState(0);
  return (
    <Page title="Reputation" tabs={REP_TABS}>
      <p className="muted">Reviews collected through TeamSight, plus ones you add from Google or Facebook. Replies to Google and Facebook need those accounts connected, which is not built yet; copy your reply there.</p>
      <Resource key={k} endpoint="/reviews" noun="review" columns={[{ key: 'reviewer', label: 'From' }, { key: 'rating', label: 'Rating', render: (r) => '★'.repeat(r.rating) }, { key: 'body', label: 'Review', render: (r) => String(r.body).slice(0, 100) }, { key: 'platform', label: 'Where' }, { key: 'reply', label: 'Replied', render: (r) => (r.reply ? '✓' : '') }]}
        fields={[{ key: 'reviewer', label: 'Name', required: true }, { key: 'rating', label: 'Rating (1–5)', type: 'number', required: true }, { key: 'body', label: 'Review', type: 'textarea' }, { key: 'platform', label: 'Where', type: 'select', options: ['google', 'facebook', 'internal', 'other'], required: true }, { key: 'show_in_widget', label: 'Show on the website widget', type: 'checkbox' }]}
        defaults={{ platform: 'google', rating: 5, show_in_widget: true }}
        rowActions={(r) => <button className="btn small" onClick={() => { setReply(r); setText(r.reply ?? ''); }}>Reply</button>} />
      {reply && <Drawer title={`Reply to ${reply.reviewer}`} onClose={() => setReply(null)}>
        <Err msg={act.error} /><p>{'★'.repeat(reply.rating)} {reply.body}</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row" style={{ marginTop: 8 }}><button className="btn" onClick={() => act.run(async () => { const r = await api(`/reviews/${reply.id}/suggest-reply`, { body: {} }); setText(r.text); })}>✦ Suggest</button>
          <button className="btn primary" disabled={!text.trim()} onClick={() => act.run(async () => { await api(`/reviews/${reply.id}/reply`, { body: { reply: text } }); setReply(null); setK(k + 1); })}>Save reply</button><Copy text={text} /></div>
      </Drawer>}
    </Page>
  );
}

export function ReviewWidgets() {
  const { data } = useLoad<any>('/reputation/overview');
  return (
    <Page title="Reputation" tabs={REP_TABS}>
      {!data ? <Loading /> : <div className="card"><h2>Reviews widget</h2><p className="muted">Shows your 4 and 5 star reviews on your website.</p><p className="mono">{data.widget}</p><Copy text={data.widget} label="Copy code" />
        <iframe title="Widget preview" className="preview-frame" style={{ marginTop: 12, height: 420 }} src={data.widget.match(/src="([^"]+)"/)?.[1]} /></div>}
    </Page>
  );
}

// ---- Reporting -----------------------------------------------------------------------------
export const REPORT_TABS = [{ to: '/reporting', label: 'Attribution' }, { to: '/reporting/appointments', label: 'Appointments' }, { to: '/reporting/calls', label: 'Calls' }, { to: '/reporting/agents', label: 'Team' }, { to: '/reporting/revenue', label: 'Revenue' }];
function useDays() { const [days, setDays] = useState(30); return { days, picker: <select style={{ width: 150 }} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select> }; }

export function Attribution() {
  const { days, picker } = useDays();
  const { data } = useLoad<{ items: any[] }>(`/reports/attribution?days=${days}`, [days]);
  return <Page title="Reporting" tabs={REPORT_TABS} actions={picker}>{!data ? <Loading /> : data.items.length === 0 ? <Empty>No leads in this period.</Empty> : (
    <div className="table-wrap"><table className="t"><thead><tr><th>Source</th><th>Leads</th><th>Appointments</th><th>Won</th><th>Revenue</th><th>Lead → won</th></tr></thead><tbody>
      {data.items.map((r) => <tr key={r.source}><td>{r.source}</td><td>{r.leads}</td><td>{r.appointments}</td><td>{r.won}</td><td>{money(r.revenue)}</td><td>{r.leads ? Math.round((r.won / r.leads) * 100) : 0}%</td></tr>)}</tbody></table></div>)}</Page>;
}
export function AppointmentReport() {
  const { days, picker } = useDays();
  const { data } = useLoad<any>(`/reports/appointments?days=${days}`, [days]);
  return <Page title="Reporting" tabs={REPORT_TABS} actions={picker}>{!data ? <Loading /> : <div className="grid2">
    <div className="card"><h2>By status</h2>{data.byStatus.length ? <Bars rows={data.byStatus.map((s: any) => ({ label: s.status, value: s.n }))} /> : <Empty>None.</Empty>}</div>
    <div className="card"><h2>By calendar</h2>{data.byCalendar.length ? <Bars rows={data.byCalendar.map((s: any) => ({ label: s.name, value: s.n, text: `${s.n} (${s.showed} showed)` }))} /> : <Empty>None.</Empty>}</div></div>}</Page>;
}
export function CallReport() {
  const { days, picker } = useDays();
  const { data } = useLoad<{ items: any[] }>(`/reports/calls?days=${days}`, [days]);
  return <Page title="Reporting" tabs={REPORT_TABS} actions={picker}><p className="muted">Calls logged in Conversations. Automatic call tracking needs a phone provider, which is not connected yet.</p>{!data ? <Loading /> : data.items.length === 0 ? <Empty>No calls logged.</Empty> : (
    <div className="table-wrap"><table className="t"><thead><tr><th>Direction</th><th>Result</th><th>Calls</th><th>Minutes</th></tr></thead><tbody>{data.items.map((r, i) => <tr key={i}><td>{r.direction}</td><td>{r.status}</td><td>{r.n}</td><td>{Math.round(r.seconds / 60)}</td></tr>)}</tbody></table></div>)}</Page>;
}
export function AgentReport() {
  const { days, picker } = useDays();
  const { data } = useLoad<{ items: any[] }>(`/reports/agents?days=${days}`, [days]);
  return <Page title="Reporting" tabs={REPORT_TABS} actions={picker}>{!data ? <Loading /> : (
    <div className="table-wrap"><table className="t"><thead><tr><th>Team member</th><th>Messages</th><th>Calls</th><th>Appointments</th><th>Tasks done</th><th>Deals won</th><th>Won value</th></tr></thead><tbody>
      {data.items.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.messages}</td><td>{r.calls}</td><td>{r.appointments}</td><td>{r.tasks_done}</td><td>{r.won}</td><td>{money(r.won_value)}</td></tr>)}</tbody></table></div>)}</Page>;
}
export function RevenueReport() {
  const { data } = useLoad<{ items: any[] }>('/reports/revenue');
  return <Page title="Reporting" tabs={REPORT_TABS}>{!data ? <Loading /> : data.items.length === 0 ? <Empty>No payments yet.</Empty> : <div className="card"><h2>Collected by month</h2><Bars rows={data.items.map((r) => ({ label: r.month, value: r.collected, text: money(r.collected) }))} /></div>}</Page>;
}

// ---- AI agents ----------------------------------------------------------------------------
export const AI_TABS = [{ to: '/ai', label: 'Agents' }, { to: '/ai/knowledge', label: 'Knowledge base' }, { to: '/ai/content', label: 'Content AI' }, { to: '/ai/usage', label: 'AI usage & key' }];

export function Agents() {
  const status = useLoad<any>('/ai-status');
  return (
    <Page title="AI Agents" tabs={AI_TABS}>
      {status.data && !status.data.configured && <div className="notice">AI agents need your own AI key. Add it under <Link to="/ai/usage">AI usage & key</Link>. Until then, suggestions use simple templates.</div>}
      <p className="muted">A conversation agent drafts replies from your knowledge base in Conversations ("Suggest reply"). In "suggest" mode a person always sends the reply. Fully automatic replies and voice agents are not built yet.</p>
      <Resource endpoint="/ai-agents" noun="agent" columns={[{ key: 'name', label: 'Name' }, { key: 'kind', label: 'Type' }, { key: 'mode', label: 'Mode', render: (r) => <Badge value={r.mode} /> }, { key: 'active', label: 'On', render: (r) => (r.active ? '✓' : '') }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'kind', label: 'Type', type: 'select', options: ['conversation', 'content', 'voice'], required: true }, { key: 'mode', label: 'Mode', type: 'select', options: [{ value: 'suggest', label: 'Suggest replies' }, { value: 'off', label: 'Off' }], required: true },
          { key: 'goal', label: 'Goal', placeholder: 'e.g. Book a site visit' }, { key: 'instructions', label: 'How it should talk', type: 'textarea' }, { key: 'channels', label: 'Channels', type: 'multiselect', options: ['sms', 'whatsapp', 'email', 'live_chat', 'facebook', 'instagram'] }, { key: 'active', label: 'On', type: 'checkbox' }]}
        defaults={{ kind: 'conversation', mode: 'suggest', active: true, channels: ['sms', 'live_chat'] }} />
    </Page>
  );
}
export function KnowledgeBase() {
  return (
    <Page title="AI Agents" tabs={AI_TABS}>
      <p className="muted">Facts your agents may use: prices, hours, services, policies. Agents are told to use only what is written here.</p>
      <Resource endpoint="/kb" noun="entry" search columns={[{ key: 'title', label: 'Title' }, { key: 'body', label: 'Text', render: (r) => String(r.body).slice(0, 120) }]} fields={[{ key: 'title', label: 'Title', required: true }, { key: 'body', label: 'Text', type: 'textarea', required: true }]} />
    </Page>
  );
}
export const AiContent = () => <ContentAI tabs={AI_TABS} title="AI Agents" />;
export function AiUsage() {
  const { data, reload } = useLoad<any>('/ai-status');
  const [key, setKey] = useState(''); const [model, setModel] = useState('');
  useEffect(() => { if (data) setModel(data.model); }, [data]);
  const act = useAction();
  return (
    <Page title="AI Agents" tabs={AI_TABS}>
      {!data ? <Loading /> : <div className="card">
        <h2>Your AI key</h2>
        <p className="muted">TeamSight uses the AI account you bring, so the cost and the data agreement are yours. The key is stored encrypted and never shown again.</p>
        <Err msg={act.error} />
        <p>Status: {data.configured ? <Badge value="connected" /> : <Badge value="not connected" />} · {data.calls} AI calls so far</p>
        <Field label="Anthropic API key"><input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={data.configured ? 'Saved. Type to replace.' : 'sk-ant-…'} /></Field>
        <Field label="Model"><input value={model} onChange={(e) => setModel(e.target.value)} /></Field>
        <div className="row"><button className="btn primary" onClick={() => act.run(async () => { await put('/settings/integrations/ai', { settings: { model, calls: String(data.calls ?? 0) }, secrets: key ? { apiKey: key } : {} }); setKey(''); reload(); }, 'Saved')}>Save</button>
          {data.configured && <button className="btn danger" onClick={() => act.run(async () => { await del('/settings/integrations/ai'); reload(); })}>Remove key</button>}</div>
      </div>}
    </Page>
  );
}
