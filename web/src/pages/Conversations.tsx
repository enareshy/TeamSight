import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, patch } from '../lib/api';
import { ago, dateTime, name } from '../lib/format';
import { Badge, Copy, Empty, Err, Loading, Page, toast, useAction, useLoad } from '../components/ui';
import { Resource, UserPicker } from '../components/resource';

export const CONV_TABS = [
  { to: '/conversations', label: 'Conversations' }, { to: '/conversations/manual-actions', label: 'Manual actions' }, { to: '/conversations/snippets', label: 'Snippets' },
  { to: '/conversations/trigger-links', label: 'Trigger links' }, { to: '/conversations/analytics', label: 'Analytics' },
];
const CHANNELS = ['sms', 'email', 'whatsapp', 'facebook', 'instagram', 'gbp', 'live_chat', 'comment'];

export function Conversations() {
  const [sp, setSp] = useSearchParams();
  const [tab, setTab] = useState('all'); const [q, setQ] = useState('');
  const active = sp.get('c');
  const list = useLoad<{ items: any[] }>(`/conversations?tab=${tab}&q=${encodeURIComponent(q)}`, [tab, q]);
  const conv = useLoad<any>(active ? `/conversations/${active}` : null, [active]);
  const templates = useLoad<{ items: any[] }>('/templates');
  const [channel, setChannel] = useState('sms'); const [body, setBody] = useState(''); const [subject, setSubject] = useState('');
  const [aiNote, setAiNote] = useState('');
  const act = useAction();
  const msgsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { msgsRef.current?.scrollTo(0, 1e9); }, [conv.data]);
  useEffect(() => { if (conv.data?.conversation?.last_channel && conv.data.conversation.last_channel !== 'call') setChannel(conv.data.conversation.last_channel); }, [conv.data?.conversation?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Poll for new messages while the page is open.
  useEffect(() => { const t = setInterval(() => { list.reload(); if (active) conv.reload(); }, 15000); return () => clearInterval(t); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = conv.data?.conversation;
  const send = () => act.run(async () => {
    await api(`/conversations/${active}/messages`, { body: { channel, body, subject: channel === 'email' ? subject : undefined } });
    setBody(''); setSubject(''); await conv.reload(); list.reload();
  });
  return (
    <Page title="Conversations" tabs={CONV_TABS}>
      <div className="inbox">
        <div className="list">
          <div style={{ padding: 10, borderBottom: '1px solid var(--line)' }}>
            <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="row" style={{ marginTop: 8, gap: 4 }}>{['unread', 'all', 'mine', 'starred', 'archived'].map((t) => <button key={t} className={`btn small${tab === t ? ' primary' : ''}`} onClick={() => setTab(t)}>{t}</button>)}</div>
          </div>
          {!list.data ? <Loading /> : list.data.items.length === 0 ? <Empty>All caught up.</Empty> : list.data.items.map((v) => (
            <a key={v.id} href={`?c=${v.id}`} className={String(v.id) === active ? 'active' : ''} onClick={(e) => { e.preventDefault(); setSp({ c: String(v.id) }); }}>
              <div className="row"><strong className="grow">{v.name}</strong>{v.unread_count > 0 && <span className="badge accent">{v.unread_count}</span>}{v.starred && '★'}</div>
              <div className="faint" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.last_channel ? `${v.last_channel} · ` : ''}{v.last_preview}</div>
              <div className="faint">{ago(v.last_message_at)}</div>
            </a>))}
        </div>
        <div className="thread">
          {!active ? <Empty>Pick a conversation on the left.</Empty> : !c ? <Loading /> : <>
            <div className="row" style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
              <strong className="grow">{c.name}</strong>
              <button className="btn small" onClick={async () => { await patch(`/conversations/${c.id}`, { starred: !c.starred }); conv.reload(); list.reload(); }}>{c.starred ? 'Unstar' : 'Star'}</button>
              <button className="btn small" onClick={async () => { await patch(`/conversations/${c.id}`, { unread: true }); list.reload(); }}>Mark unread</button>
              <button className="btn small" onClick={async () => { await patch(`/conversations/${c.id}`, { archived: !c.archived }); list.reload(); }}>{c.archived ? 'Unarchive' : 'Archive'}</button>
            </div>
            <div className="msgs" ref={msgsRef}>
              {conv.data.messages.map((m: any) => (
                <div key={m.id} className={`bubble ${m.direction}`}>
                  {m.subject && <strong>{m.subject}<br /></strong>}{m.channel === 'call' ? `📞 ${m.body}${m.call_seconds ? ` (${Math.round(m.call_seconds / 60)} min)` : ''}` : m.body}
                  <span className="meta">{m.channel} · {dateTime(m.created_at)}{m.user_name ? ` · ${m.user_name}` : ''}{!['sent', 'received', 'delivered', 'internal', 'answered'].includes(m.status) ? ` · ${m.status.replace(/_/g, ' ')}` : ''}</span>
                </div>))}
            </div>
            <div className="composer">
              <Err msg={act.error} />
              {aiNote && <div className="faint" style={{ marginBottom: 6 }}>{aiNote}</div>}
              <div className="row" style={{ marginBottom: 6 }}>
                <select style={{ width: 140 }} value={channel} onChange={(e) => setChannel(e.target.value)}>{CHANNELS.map((x) => <option key={x} value={x}>{x === 'comment' ? 'internal comment' : x.replace('_', ' ')}</option>)}</select>
                <select style={{ width: 170 }} value="" onChange={(e) => { const t = templates.data?.items.find((x) => String(x.id) === e.target.value); if (t) { setBody(t.body); if (t.subject) setSubject(t.subject); } }}>
                  <option value="">Insert snippet…</option>{templates.data?.items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
                <button className="btn small" onClick={() => act.run(async () => { const r = await api(`/conversations/${c.id}/suggest`, { body: {} }); setBody(r.text); setAiNote(r.source === 'model' ? 'AI suggestion — check it before sending.' : r.note ?? 'Template suggestion.'); })}>✦ Suggest reply</button>
                <button className="btn small" onClick={async () => { const s = window.prompt('Log a call: how many minutes?', '5'); if (s !== null) { await api(`/conversations/${c.id}/call`, { body: { seconds: Math.round(Number(s) * 60) || 0, status: 'answered' } }); conv.reload(); } }}>Log call</button>
                <button className="btn small ghost" title="Record a message the customer sent you elsewhere" onClick={async () => { const s = window.prompt('Paste the message the customer sent'); if (s) { await api(`/conversations/${c.id}/inbound`, { body: { channel, body: s } }); conv.reload(); } }}>Add received</button>
              </div>
              {channel === 'email' && <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} style={{ marginBottom: 6 }} />}
              <div className="row"><textarea className="grow" style={{ minHeight: 60 }} placeholder={channel === 'comment' ? 'Note for your team (the customer does not see this)' : 'Type a message'} value={body} onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim()) send(); }} />
                <button className="btn primary" disabled={!body.trim() || act.busy} onClick={send}>Send</button></div>
            </div>
          </>}
        </div>
        <div className="info">
          {c && <>
            <h2>{c.name}</h2><p className="muted">{c.email}<br />{c.phone}</p>
            {c.dnd && <p><span className="badge bad">Do not disturb</span></p>}
            <p className="faint">Assigned to</p>
            <UserPicker value={c.assigned_to} onChange={async (u) => { await patch(`/conversations/${c.id}`, { assigned_to: u }); conv.reload(); }} />
            <p style={{ marginTop: 12 }}><Link className="btn small" to={`/contacts/${c.contact_id}`}>Open contact</Link></p>
          </>}
        </div>
      </div>
    </Page>
  );
}

export function ManualActions() {
  const [status, setStatus] = useState('pending');
  const { data, reload } = useLoad<{ items: any[] }>(`/manual-actions?status=${status}`, [status]);
  return (
    <Page title="Conversations" tabs={CONV_TABS}>
      <p className="muted">Calls and messages that workflows asked a person to do.</p>
      <div className="row" style={{ marginBottom: 10 }}><select style={{ width: 160 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="pending">To do</option><option value="done">Done</option></select></div>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>Nothing waiting.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Contact</th><th>Type</th><th>Instructions</th><th>Workflow</th><th /></tr></thead><tbody>
          {data.items.map((a) => <tr key={a.id}><td><Link to={`/contacts/${a.contact_id}`}>{name(a)}</Link><div className="faint">{a.phone}</div></td><td><Badge value={a.kind} /></td><td>{a.instructions}</td><td className="faint">{a.workflow_name}</td>
            <td>{a.status === 'pending' && <div className="row">{a.phone && <a className="btn small" href={`tel:${a.phone}`}>Call</a>}<button className="btn small" onClick={async () => { await api(`/manual-actions/${a.id}`, { body: { status: 'done' } }); reload(); }}>Done</button><button className="btn small ghost" onClick={async () => { await api(`/manual-actions/${a.id}`, { body: { status: 'skipped' } }); reload(); }}>Skip</button></div>}</td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function Snippets({ tabs = CONV_TABS, title = 'Conversations' }: { tabs?: typeof CONV_TABS; title?: string }) {
  return (
    <Page title={title} tabs={tabs}>
      <p className="muted">Reusable texts and emails. Merge fields: {'{{contact.first_name}}'}, {'{{contact.name}}'}, {'{{location.name}}'}, {'{{user.name}}'}, {'{{custom_values.your_key}}'}.</p>
      <Resource endpoint="/templates" noun="snippet" search columns={[{ key: 'name', label: 'Name' }, { key: 'kind', label: 'Type', render: (r) => <Badge value={r.kind} /> }, { key: 'body', label: 'Text', render: (r) => <span className="faint">{String(r.body).slice(0, 90)}</span> }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'kind', label: 'Type', type: 'select', options: ['sms', 'email', 'whatsapp', 'snippet'], required: true }, { key: 'subject', label: 'Email subject' }, { key: 'body', label: 'Text', type: 'textarea' }]}
        defaults={{ kind: 'sms' }} />
    </Page>
  );
}

export function TriggerLinks({ tabs = CONV_TABS, title = 'Conversations' }: { tabs?: typeof CONV_TABS; title?: string }) {
  const base = useLoad<{ base: string }>('/trigger-links-base');
  return (
    <Page title={title} tabs={tabs}>
      <p className="muted">Put a trigger link in a message. When a contact clicks it, TeamSight records the click and can start a workflow. Add ?c={'{{contact.id}}'} so the click is tied to the contact.</p>
      <Resource endpoint="/trigger-links" noun="trigger link" columns={[{ key: 'name', label: 'Name' }, { key: 'url', label: 'Goes to' }, { key: 'clicks', label: 'Clicks' },
        { key: 'slug', label: 'Link', render: (r) => <Copy text={`${base.data?.base}${r.slug}`} label="Copy link" /> }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'url', label: 'Destination URL', required: true, placeholder: 'https://' }]} />
    </Page>
  );
}

export function ConversationAnalytics() {
  const { data } = useLoad<any>('/conversations-analytics');
  return (
    <Page title="Conversations" tabs={CONV_TABS}>
      {!data ? <Loading /> : <>
        <div className="grid3" style={{ marginBottom: 14 }}>
          <div className="card"><div className="faint">Unread conversations</div><div className="stat">{data.unread}</div></div>
          <div className="card"><div className="faint">Average first reply (30 days)</div><div className="stat">{data.avgResponseSeconds == null ? '—' : `${Math.round(data.avgResponseSeconds / 60)} min`}</div></div>
          <div className="card"><div className="faint">Messages (30 days)</div><div className="stat">{data.byChannel.reduce((s: number, r: any) => s + r.n, 0)}</div></div>
        </div>
        <div className="table-wrap"><table className="t"><thead><tr><th>Channel</th><th>Direction</th><th>Messages</th></tr></thead><tbody>
          {data.byChannel.map((r: any, i: number) => <tr key={i}><td>{r.channel}</td><td>{r.direction}</td><td>{r.n}</td></tr>)}</tbody></table></div>
      </>}
    </Page>
  );
}

export const _t = toast;
