import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, patch } from '../lib/api';
import { dateTime, money, name } from '../lib/format';
import { Badge, Copy, Empty, Err, Field, ListInput, Loading, Page, useAction, useLoad } from '../components/ui';
import { Resource, toLocalInput } from '../components/resource';
import { Snippets, TriggerLinks } from './Conversations';

export const MKT_TABS = [
  { to: '/marketing', label: 'Social planner' }, { to: '/marketing/emails', label: 'Emails' }, { to: '/marketing/snippets', label: 'Snippets' },
  { to: '/marketing/trigger-links', label: 'Trigger links' }, { to: '/marketing/affiliates', label: 'Affiliate manager' }, { to: '/marketing/brand-boards', label: 'Brand boards' }, { to: '/marketing/content-ai', label: 'Content AI' },
];
const PLATFORMS = ['facebook', 'instagram', 'linkedin', 'x', 'tiktok', 'youtube', 'pinterest', 'threads', 'bluesky', 'gbp'];

export function SocialPlanner() {
  return (
    <Page title="Marketing" tabs={MKT_TABS}>
      <div className="notice">Posts are planned and marked published on their date. Publishing to the networks themselves needs each network's account connection, which is not built yet; copy the text to post until then.</div>
      <Resource endpoint="/social-posts" noun="post" columns={[{ key: 'content', label: 'Post', render: (r) => String(r.content).slice(0, 90) }, { key: 'platforms', label: 'Accounts', render: (r) => r.platforms.join(', ') },
        { key: 'scheduled_at', label: 'When', render: (r) => dateTime(r.scheduled_at ?? r.published_at) }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }]}
        fields={[{ key: 'content', label: 'Text', type: 'textarea', required: true }, { key: 'media_url', label: 'Image or video URL' }, { key: 'platforms', label: 'Post to', type: 'multiselect', options: PLATFORMS },
          { key: 'status', label: 'Status', type: 'select', options: ['draft', 'scheduled', 'published'], required: true }, { key: 'scheduled_at', label: 'Schedule for', type: 'datetime' }]}
        defaults={{ status: 'draft', platforms: ['facebook', 'instagram'] }}
        rowActions={(r) => <Copy text={r.content} label="Copy text" />} />
    </Page>
  );
}

export function Emails() {
  const { data, reload } = useLoad<{ items: any[] }>('/campaigns');
  const nav = useNavigate();
  const act = useAction();
  return (
    <Page title="Marketing" tabs={MKT_TABS} actions={<button className="btn primary" onClick={() => act.run(async () => { const r = await api('/campaigns', { body: { name: 'New campaign', subject: '', body: '' } }); nav(`/marketing/emails/${r.id}`); })}>New campaign</button>}>
      <Err msg={act.error} />
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No email campaigns yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Subject</th><th>Status</th><th>Recipients</th><th>Sent</th></tr></thead><tbody>
          {data.items.map((c) => <tr key={c.id} className="click" onClick={() => nav(`/marketing/emails/${c.id}`)}><td>{c.name}</td><td>{c.subject}</td><td><Badge value={c.status} /></td><td>{c.recipients}</td><td className="faint">{dateTime(c.sent_at ?? c.scheduled_at)}</td></tr>)}
        </tbody></table></div>)}
      <button className="btn ghost small" style={{ marginTop: 8 }} onClick={reload}>Refresh</button>
    </Page>
  );
}

export function EmailEditor() {
  const { id } = useParams();
  const { data, reload } = useLoad<any>(`/campaigns/${id}`, [id]);
  const lists = useLoad<{ items: any[] }>('/smart-lists');
  const [f, setF] = useState<any>(null);
  const [count, setCount] = useState<number | null>(null);
  const [when, setWhen] = useState('');
  const act = useAction(); const nav = useNavigate();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return <Loading />;
  const sent = f.status === 'sent' || f.status === 'sending';
  const save = async () => { await patch(`/campaigns/${id}`, { name: f.name, subject: f.subject, preheader: f.preheader, body: f.body, audience: f.audience }); const r = await api(`/campaigns/${id}/audience`); setCount(r.count); };
  const ai = async () => { const r = await api('/content-ai', { body: { kind: 'email', brief: f.subject || f.name } }); setF({ ...f, body: r.text }); };
  return (
    <Page title={f.name} tabs={MKT_TABS} actions={<Badge value={f.status} />}>
      <Err msg={act.error} />
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <Field label="Campaign name"><input disabled={sent} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Subject"><input disabled={sent} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
          <Field label="Preview text"><input disabled={sent} value={f.preheader} onChange={(e) => setF({ ...f, preheader: e.target.value })} /></Field>
          <Field label="Message" hint="Plain text. Merge fields like {{contact.first_name}} work. An unsubscribe line is added at the end."><textarea disabled={sent} rows={14} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          {!sent && <button className="btn small" onClick={() => act.run(ai)}>✦ Draft with Content AI</button>}
        </div>
        <div className="card">
          <h2>Who gets it</h2>
          <label className="row"><input type="checkbox" disabled={sent} checked={!!f.audience?.all} onChange={(e) => setF({ ...f, audience: { ...f.audience, all: e.target.checked } })} /> Everyone with an email (not on do-not-disturb)</label>
          {!f.audience?.all && <>
            <Field label="Contacts with any of these tags"><ListInput value={f.audience?.tags ?? []} onChange={(v) => setF({ ...f, audience: { ...f.audience, tags: v } })} /></Field>
            <Field label="Or a smart list"><select disabled={sent} value={f.audience?.smart_list_id ?? ''} onChange={(e) => setF({ ...f, audience: { ...f.audience, smart_list_id: e.target.value ? Number(e.target.value) : null } })}><option value="">—</option>{lists.data?.items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          </>}
          {count !== null && <p className="notice">{count} contacts will receive this.</p>}
          {sent ? <p className="muted">Sent to {f.recipients} contacts on {dateTime(f.sent_at)}.</p> : <>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => act.run(save, 'Saved')}>Save</button>
              <button className="btn" onClick={() => act.run(async () => { await save(); const r = await api(`/campaigns/${id}/test`, { body: {} }); return r; }, 'Test sent to you')}>Send me a test</button>
            </div>
            <Field label="Schedule for later (optional)"><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
            <button className="btn primary" disabled={act.busy} onClick={() => act.run(async () => {
              await save();
              if (!window.confirm(when ? `Schedule this email for ${when}?` : 'Send this email now to everyone in the audience?')) return;
              await api(`/campaigns/${id}/send`, { body: { scheduled_at: when ? new Date(when).toISOString() : null } }); reload();
            }, when ? 'Scheduled' : 'Sending')}>{when ? 'Schedule' : 'Send now'}</button>
          </>}
          <button className="btn ghost small" style={{ marginTop: 12 }} onClick={() => nav('/marketing/emails')}>Back to campaigns</button>
        </div>
      </div>
    </Page>
  );
}

export const MarketingSnippets = () => <Snippets tabs={MKT_TABS} title="Marketing" />;
export const MarketingTriggerLinks = () => <TriggerLinks tabs={MKT_TABS} title="Marketing" />;

export function Affiliates() {
  const refs = useLoad<{ items: any[]; linkBase: string }>('/affiliate-referrals');
  return (
    <Page title="Marketing" tabs={MKT_TABS}>
      <p className="muted">Partners share their link. People who arrive through it and fill in a form are tied to the partner; when their invoice is paid, the commission is worked out.</p>
      <Resource endpoint="/affiliates" noun="affiliate" columns={[{ key: 'name', label: 'Name' }, { key: 'code', label: 'Code' }, { key: 'commission_percent', label: 'Commission %' }, { key: 'active', label: 'Active', render: (r) => <Badge value={r.active ? 'active' : 'off'} /> },
        { key: 'link', label: 'Link', render: (r) => <Copy text={`${refs.data?.linkBase ?? ''}${r.code}`} label="Copy link" /> }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'email', label: 'Email' }, { key: 'code', label: 'Code', required: true, hint: 'Letters and numbers, e.g. RAVI10' }, { key: 'commission_percent', label: 'Commission %', type: 'number' }, { key: 'active', label: 'Active', type: 'checkbox' }]}
        defaults={{ commission_percent: 10, active: true }} />
      <h2 style={{ marginTop: 20 }}>Referrals</h2>
      {!refs.data ? <Loading /> : refs.data.items.length === 0 ? <Empty>No referrals yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Partner</th><th>Customer</th><th>Sales</th><th>Commission</th><th>Status</th></tr></thead><tbody>
          {refs.data.items.map((r) => <tr key={r.id}><td>{r.affiliate}</td><td>{name(r)}</td><td>{money(r.sale_amount)}</td><td>{money(r.commission)}</td>
            <td><select value={r.status} onChange={async (e) => { await patch(`/affiliate-referrals/${r.id}`, { status: e.target.value }); refs.reload(); }}>{['pending', 'approved', 'paid'].map((s) => <option key={s}>{s}</option>)}</select></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function BrandBoards() {
  return (
    <Page title="Marketing" tabs={MKT_TABS}>
      <Resource endpoint="/brand-boards" noun="brand board" columns={[{ key: 'name', label: 'Name' }, { key: 'colors', label: 'Colours', render: (r) => <span className="row">{r.colors.map((c: string) => <span key={c} title={c} style={{ width: 18, height: 18, borderRadius: 5, background: c, display: 'inline-block' }} />)}</span> }, { key: 'fonts', label: 'Fonts', render: (r) => r.fonts.join(', ') }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'colors', label: 'Colours', type: 'list', placeholder: '#7c6cf5, #2ed3b7' }, { key: 'fonts', label: 'Fonts', type: 'list' }, { key: 'logo_urls', label: 'Logo URLs', type: 'list' }, { key: 'notes', label: 'Notes', type: 'textarea' }]} />
    </Page>
  );
}

export function ContentAI({ tabs = MKT_TABS, title = 'Marketing' }: { tabs?: typeof MKT_TABS; title?: string }) {
  const [kind, setKind] = useState('social_post'); const [brief, setBrief] = useState(''); const [tone, setTone] = useState('friendly');
  const [out, setOut] = useState<any>(null); const act = useAction();
  return (
    <Page title={title} tabs={tabs}>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <Err msg={act.error} />
          <Field label="What to write"><select value={kind} onChange={(e) => setKind(e.target.value)}>{['social_post', 'email', 'ad', 'blog', 'sms'].map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}</select></Field>
          <Field label="Brief" hint="Facts, offer, audience. The AI will not invent prices or dates."><textarea value={brief} onChange={(e) => setBrief(e.target.value)} /></Field>
          <Field label="Tone"><input value={tone} onChange={(e) => setTone(e.target.value)} /></Field>
          <button className="btn primary" disabled={act.busy || brief.length < 3} onClick={() => act.run(async () => setOut(await api('/content-ai', { body: { kind, brief, tone } })))}>{act.busy ? 'Writing…' : 'Write it'}</button>
        </div>
        <div className="card">{out ? <><p className="faint">{out.source === 'model' ? 'Written by your AI model. Check it before using.' : out.note}</p><p style={{ whiteSpace: 'pre-wrap' }}>{out.text}</p><Copy text={out.text} /></> : <Empty>Your draft appears here.</Empty>}</div>
      </div>
    </Page>
  );
}
export { toLocalInput };
