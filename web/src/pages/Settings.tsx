import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { api, del, patch, put } from '../lib/api';
import { dateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { Badge, Copy, Drawer, Empty, Err, Field, Loading, Modal, confirmed, toast, useAction, useLoad } from '../components/ui';
import { Resource } from '../components/resource';

const SECTIONS: { group: string; items: [string, string][] }[] = [
  { group: 'My business', items: [['business', 'Business profile'], ['profile', 'My profile'], ['team', 'Team & permissions'], ['pipelines', 'Opportunities & pipelines']] },
  { group: 'Business services', items: [['calendars', 'Calendars'], ['email', 'Email services'], ['phone', 'Phone numbers'], ['whatsapp', 'WhatsApp']] },
  { group: 'Other settings', items: [['custom-fields', 'Custom fields'], ['custom-values', 'Custom values'], ['tags', 'Tags'], ['domains', 'Domains & URL redirects'], ['integrations', 'Integrations'],
    ['businessview', 'BusinessView & API'], ['menu-links', 'Menu links'], ['webhooks', 'Webhooks'], ['audit', 'Audit logs'], ['brand', 'Brand boards']] },
];

export function SettingsLayout() {
  useEffect(() => { document.title = 'Settings · TeamSight'; }, []);
  return (
    <div className="builder" style={{ gridTemplateColumns: '220px minmax(0,1fr)' }}>
      <nav className="nav card" style={{ padding: 8, alignSelf: 'start' }}>
        {SECTIONS.map((s) => <div key={s.group}><div className="group">{s.group}</div>{s.items.map(([k, l]) => <NavLink key={k} to={`/settings/${k}`}>{l}</NavLink>)}</div>)}
      </nav>
      <div><Outlet /></div>
    </div>
  );
}

const H = ({ title, children }: { title: string; children?: React.ReactNode }) => <div className="page-head"><h1>{title}</h1><div className="row">{children}</div></div>;

export function BusinessProfile() {
  const { me, refresh } = useSession();
  const [f, setF] = useState<any>(me?.location ?? {});
  const act = useAction();
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div><H title="Business profile" />
      <div className="card"><Err msg={act.error} />
        <p className="faint">Location ID: <span className="mono">{me?.location.public_id}</span></p>
        <div className="grid2">
          <Field label="Business name"><input value={f.name ?? ''} onChange={set('name')} /></Field>
          <Field label="Email"><input value={f.email ?? ''} onChange={set('email')} /></Field>
          <Field label="Phone"><input value={f.phone ?? ''} onChange={set('phone')} /></Field>
          <Field label="Website"><input value={f.website ?? ''} onChange={set('website')} /></Field>
          <Field label="Street address"><input value={f.address ?? ''} onChange={set('address')} /></Field>
          <Field label="City"><input value={f.city ?? ''} onChange={set('city')} /></Field>
          <Field label="State"><input value={f.state ?? ''} onChange={set('state')} /></Field>
          <Field label="Country"><input value={f.country ?? ''} onChange={set('country')} /></Field>
          <Field label="Time zone"><input value={f.timezone ?? ''} onChange={set('timezone')} placeholder="Asia/Kolkata" /></Field>
          <Field label="Currency"><input value={f.currency ?? ''} onChange={set('currency')} placeholder="INR" /></Field>
          <Field label="Logo URL"><input value={f.logo_url ?? ''} onChange={set('logo_url')} /></Field>
          <Field label="Google review link" hint="Happy customers are sent here from review requests."><input value={f.google_review_url ?? ''} onChange={set('google_review_url')} /></Field>
        </div>
        <button className="btn primary" disabled={act.busy} onClick={() => act.run(async () => {
          const keys = ['name', 'email', 'phone', 'website', 'address', 'city', 'state', 'country', 'timezone', 'currency', 'logo_url', 'google_review_url'];
          await patch('/settings/business', Object.fromEntries(keys.map((k) => [k, f[k] === '' ? null : f[k]]).filter(([k, v]) => !(k === 'name' && !v)))); await refresh();
        }, 'Saved')}>Save</button></div>
    </div>
  );
}

export function MyProfile() {
  const { me, refresh } = useSession();
  const [f, setF] = useState({ name: me?.user.name ?? '', phone: me?.user.phone ?? '', currentPassword: '', password: '' });
  const act = useAction();
  return (
    <div><H title="My profile" />
      <div className="card"><Err msg={act.error} />
        <p className="faint">{me?.user.email}</p>
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <h3>Change password</h3>
        <div className="grid2"><Field label="Current password"><input type="password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></Field>
          <Field label="New password"><input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field></div>
        <button className="btn primary" onClick={() => act.run(async () => { await patch('/me/profile', { name: f.name, phone: f.phone || null, ...(f.password ? { password: f.password, currentPassword: f.currentPassword } : {}) }); setF({ ...f, password: '', currentPassword: '' }); await refresh(); }, 'Saved')}>Save</button></div>
    </div>
  );
}

export function Team() {
  const { data, reload, error } = useLoad<any>('/settings/users');
  const { me } = useSession();
  const [inv, setInv] = useState<any>(null); const [edit, setEdit] = useState<any>(null); const [link, setLink] = useState('');
  const act = useAction();
  const isAdmin = me?.role === 'admin';
  const Perms = ({ value, onChange }: { value: Record<string, boolean>; onChange: (v: Record<string, boolean>) => void }) => (
    <div className="grid3">{(data?.modules ?? []).map((m: string) => <label key={m} className="row"><input type="checkbox" checked={m === 'settings' ? value[m] === true : value[m] !== false} onChange={(e) => onChange({ ...value, [m]: e.target.checked })} />{m}</label>)}</div>);
  return (
    <div><H title="Team & permissions">{isAdmin && <button className="btn primary" onClick={() => setInv({ email: '', name: '', role: 'user', permissions: {} })}>Invite</button>}</H>
      <Err msg={error || act.error} />
      {!data ? <Loading /> : <>
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Sees</th><th /></tr></thead><tbody>
          {data.users.map((u: any) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td><Badge value={u.role} /></td><td className="faint">{u.role === 'admin' ? 'Everything' : `${data.modules.filter((m: string) => (m === 'settings' ? u.permissions[m] === true : u.permissions[m] !== false)).length} areas${u.only_assigned ? ' · only assigned' : ''}`}</td>
            <td>{isAdmin && u.id !== me?.user.id && <button className="btn small" onClick={() => setEdit(u)}>Edit</button>}</td></tr>)}
        </tbody></table></div>
        {data.invites.length > 0 && <div className="card"><h2>Invites waiting</h2>{data.invites.map((i: any) => <div key={i.id} className="row"><span className="grow">{i.email} · {i.role}</span><button className="btn small ghost" onClick={async () => { await del(`/settings/invites/${i.id}`); reload(); }}>Withdraw</button></div>)}</div>}
      </>}
      {inv && <Modal title="Invite a team member" onClose={() => { setInv(null); setLink(''); }}>
        {link ? <><p>The invite is on its way by email. You can also share this link with them directly:</p><p className="mono">{link}</p><Copy text={link} /></> : <>
          <Field label="Email"><input value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></Field>
          <Field label="Name"><input value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></Field>
          <Field label="Role"><select value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })}><option value="user">User</option><option value="admin">Admin (everything)</option></select></Field>
          {inv.role === 'user' && <Field label="Areas they can open"><Perms value={inv.permissions} onChange={(p) => setInv({ ...inv, permissions: p })} /></Field>}
          <button className="btn primary" onClick={() => act.run(async () => { const r = await api('/settings/invites', { body: inv }); setLink(r.link); reload(); })}>Send invite</button></>}
      </Modal>}
      {edit && <Drawer title={edit.name || edit.email} onClose={() => setEdit(null)}>
        <Field label="Role"><select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}><option value="user">User</option><option value="admin">Admin</option></select></Field>
        {edit.role === 'user' && <>
          <Field label="Areas they can open"><Perms value={edit.permissions} onChange={(p) => setEdit({ ...edit, permissions: p })} /></Field>
          <label className="row"><input type="checkbox" checked={edit.only_assigned} onChange={(e) => setEdit({ ...edit, only_assigned: e.target.checked })} /> Only see contacts, conversations and deals assigned to them</label></>}
        <div className="row" style={{ marginTop: 12 }}><button className="btn primary" onClick={() => act.run(async () => { await patch(`/settings/users/${edit.id}`, { role: edit.role, permissions: edit.permissions, only_assigned: edit.only_assigned }); setEdit(null); reload(); }, 'Saved')}>Save</button>
          <button className="btn danger" onClick={() => confirmed('Remove this person from the account?') && act.run(async () => { await del(`/settings/users/${edit.id}`); setEdit(null); reload(); })}>Remove</button></div>
      </Drawer>}
    </div>
  );
}

export const PipelinesLink = () => <div><H title="Opportunities & pipelines" /><div className="card"><p>Pipelines and their stages are edited on the Opportunities page.</p><Link className="btn" to="/opportunities/pipelines">Edit pipelines</Link></div></div>;
export const CalendarsLink = () => <div><H title="Calendars" /><div className="card"><p>Calendars, weekly hours, team members and time off are on the Calendars page.</p><Link className="btn" to="/calendars/settings">Calendar settings</Link></div></div>;
export const BrandLink = () => <div><H title="Brand boards" /><div className="card"><p>Brand colours, fonts and logos live in Marketing.</p><Link className="btn" to="/marketing/brand-boards">Brand boards</Link></div></div>;

/** Integrations: what each one needs, saved per account. Secrets are encrypted and never shown again. */
const CATALOG: { kind: string; name: string; about: string; settings?: [string, string][]; secrets?: [string, string][]; status: 'ready' | 'saved' }[] = [
  { kind: 'ai', name: 'AI (Anthropic)', about: 'Your own AI key for reply suggestions, content and review replies.', settings: [['model', 'Model']], secrets: [['apiKey', 'API key']], status: 'ready' },
  { kind: 'whatsapp', name: 'WhatsApp Business', about: 'Send and receive WhatsApp messages through the Cloud API.', settings: [['phoneNumberId', 'Phone number ID'], ['businessAccountId', 'Business account ID']], secrets: [['token', 'Access token']], status: 'saved' },
  { kind: 'sms', name: 'SMS provider', about: 'Text messages through your SMS provider (for example MSG91 or Twilio).', settings: [['provider', 'Provider'], ['senderId', 'Sender ID']], secrets: [['apiKey', 'API key']], status: 'saved' },
  { kind: 'email', name: 'Email sending', about: 'Send email from your own domain (Resend, SMTP or similar).', settings: [['provider', 'Provider'], ['fromAddress', 'From address']], secrets: [['apiKey', 'API key or SMTP password']], status: 'saved' },
  { kind: 'razorpay', name: 'Razorpay', about: 'Collect card and UPI payments on invoices.', settings: [['keyId', 'Key ID']], secrets: [['keySecret', 'Key secret'], ['webhookSecret', 'Webhook secret']], status: 'saved' },
  { kind: 'stripe', name: 'Stripe', about: 'Collect card payments on invoices.', settings: [['publishableKey', 'Publishable key']], secrets: [['secretKey', 'Secret key']], status: 'saved' },
  { kind: 'google', name: 'Google Business Profile & Calendar', about: 'Sync reviews and calendar events.', settings: [['accountEmail', 'Google account email']], status: 'saved' },
  { kind: 'facebook', name: 'Facebook & Instagram', about: 'Messenger, Instagram DMs and lead ads.', settings: [['pageId', 'Page ID']], secrets: [['pageToken', 'Page access token']], status: 'saved' },
  { kind: 'slack', name: 'Slack', about: 'Post team notifications to a Slack channel.', settings: [['channel', 'Channel']], secrets: [['webhookUrl', 'Incoming webhook URL']], status: 'saved' },
  { kind: 'quickbooks', name: 'Accounting (QuickBooks, Xero, Zoho Books)', about: 'Copy invoices and payments to your books.', settings: [['provider', 'Provider'], ['companyId', 'Company ID']], secrets: [['token', 'Access token']], status: 'saved' },
];

export function Integrations() {
  const { data, reload } = useLoad<{ items: any[] }>('/settings/integrations');
  const [open, setOpen] = useState<(typeof CATALOG)[number] | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({}); const [secs, setSecs] = useState<Record<string, string>>({});
  const act = useAction();
  const saved = (k: string) => data?.items.find((i) => i.kind === k);
  return (
    <div><H title="Integrations" />
      <p className="muted">Only the AI connection is used by TeamSight today. The others store your details so the connection can be switched on when that provider is built; messages and payments are recorded in TeamSight until then. See docs/integrations.md.</p>
      {!data ? <Loading /> : <div className="grid2">{CATALOG.map((c) => <div key={c.kind} className="card" style={{ margin: 0 }}>
        <div className="row"><strong className="grow">{c.name}</strong>{saved(c.kind) ? <Badge value="connected" /> : null}{c.status === 'saved' && <span className="badge">details only</span>}</div>
        <p className="muted">{c.about}</p>
        <button className="btn small" onClick={() => { setOpen(c); setVals(saved(c.kind)?.settings ?? {}); setSecs({}); }}>{saved(c.kind) ? 'Manage' : 'Connect'}</button></div>)}</div>}
      <div className="card" style={{ marginTop: 14 }}><strong>BusinessView</strong><p className="muted">Link TeamSight and your BusinessView desk.</p><Link className="btn small" to="/settings/businessview">Set up</Link></div>
      {open && <Drawer title={open.name} onClose={() => setOpen(null)}>
        <Err msg={act.error} />
        {(open.settings ?? []).map(([k, l]) => <Field key={k} label={l}><input value={vals[k] ?? ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /></Field>)}
        {(open.secrets ?? []).map(([k, l]) => <Field key={k} label={l} hint={saved(open.kind)?.has_secrets ? 'Saved. Leave empty to keep it.' : undefined}><input type="password" value={secs[k] ?? ''} onChange={(e) => setSecs({ ...secs, [k]: e.target.value })} /></Field>)}
        <div className="row"><button className="btn primary" onClick={() => act.run(async () => { await put(`/settings/integrations/${open.kind}`, { settings: vals, secrets: secs }); setOpen(null); reload(); }, 'Saved')}>Save</button>
          {saved(open.kind) && <button className="btn danger" onClick={() => act.run(async () => { await del(`/settings/integrations/${open.kind}`); setOpen(null); reload(); })}>Disconnect</button>}</div>
      </Drawer>}
    </div>
  );
}

export function IntegrationShortcut({ kind, title, text }: { kind: string; title: string; text: string }) {
  const { data } = useLoad<{ items: any[] }>('/settings/integrations');
  const on = data?.items.some((i) => i.kind === kind);
  return <div><H title={title} /><div className="card"><p>{text}</p><p>Status: {on ? <Badge value="connected" /> : <Badge value="not connected" />}</p><Link className="btn" to="/settings/integrations">Manage in Integrations</Link></div></div>;
}

export function BusinessViewSettings() {
  const { data, reload } = useLoad<any>('/settings/api');
  const integ = useLoad<{ items: any[] }>('/settings/integrations');
  const [token, setToken] = useState('');
  const [url, setUrl] = useState('');
  const { me, refresh } = useSession();
  const act = useAction();
  const bv = integ.data?.items.find((i) => i.kind === 'businessview');
  useEffect(() => { setUrl(bv?.settings?.url ?? me?.businessViewUrl ?? ''); }, [bv, me]);
  const bvLink = me?.menuLinks.find((l) => l.name === 'BusinessView');
  return (
    <div><H title="BusinessView & API" />
      <Err msg={act.error} />
      <div className="card"><h2>1. Open BusinessView from TeamSight</h2>
        <p className="muted">The "BusinessView" link in the sidebar opens your BusinessView desk. Change its address if BusinessView runs somewhere else.</p>
        <Field label="BusinessView address"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></Field>
        <button className="btn primary" onClick={() => act.run(async () => {
          await put('/settings/integrations/businessview', { settings: { url } });
          if (bvLink) await patch(`/settings/menu-links/${bvLink.id}`, { url });
          else await api('/settings/menu-links', { body: { name: 'BusinessView', url, icon: 'briefcase', open_mode: 'new_tab', all_accounts: true } });
          await refresh(); integ.reload();
        }, 'Saved')}>Save</button>
      </div>
      <div className="card"><h2>2. Let BusinessView read TeamSight</h2>
        <p className="muted">In BusinessView, open Connections › CRM › External CRM and paste these three values. BusinessView then reads your contacts, pipeline, appointments and invoices from TeamSight. Nothing is written back.</p>
        {!data ? <Loading /> : <>
          <Field label="Account or location ID"><div className="row"><span className="mono grow">{data.locationId}</span><Copy text={data.locationId} /></div></Field>
          <Field label="Private API token">{token ? <div><div className="row"><span className="mono grow">{token}</span><Copy text={token} /></div><p className="faint">Shown once. Copy it now.</p></div>
            : <div className="row"><span className="grow faint">{data.tokenHint ? `Token ending …${data.tokenHint} is active.` : 'No token yet.'}</span>
              <button className="btn small" onClick={() => (!data.tokenHint || confirmed('Making a new token stops the old one. Continue?')) && act.run(async () => { const r = await api('/settings/api/token', { body: {} }); setToken(r.token); reload(); })}>{data.tokenHint ? 'Make a new token' : 'Make a token'}</button></div>}</Field>
          <Field label="Link to your CRM"><div className="row"><span className="mono grow">{data.appLink}</span><Copy text={data.appLink} /></div></Field>
          <p className="faint">API base for developers: <span className="mono">{data.apiBase}</span> · send <span className="mono">Authorization: Bearer &lt;token&gt;</span>. Endpoints are listed in docs/api.md.</p>
        </>}
      </div>
    </div>
  );
}

export function MenuLinks() {
  return (
    <div><H title="Menu links" />
      <p className="muted">Links to other apps shown in the sidebar for everyone. "Open inside TeamSight" works only for sites that allow being embedded.</p>
      <Resource endpoint="/settings/menu-links" noun="menu link" columns={[{ key: 'name', label: 'Name' }, { key: 'url', label: 'Address' }, { key: 'open_mode', label: 'Opens', render: (r) => r.open_mode.replace('_', ' ') }, { key: 'scope', label: 'Shown in', render: (r) => (r.location_id ? 'This account' : 'All accounts') }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'url', label: 'Address', required: true, placeholder: 'https://' }, { key: 'open_mode', label: 'Opens', type: 'select', required: true, options: [{ value: 'new_tab', label: 'In a new tab' }, { value: 'embed', label: 'Inside TeamSight' }, { value: 'same_tab', label: 'In the same tab' }] },
          { key: 'admins_only', label: 'Admins only', type: 'checkbox' }, { key: 'position', label: 'Order', type: 'number' }]}
        defaults={{ open_mode: 'new_tab', position: 0 }} />
    </div>
  );
}

export const CustomFields = () => <div><H title="Custom fields" /><Resource endpoint="/settings/custom-fields" noun="custom field"
  columns={[{ key: 'label', label: 'Label' }, { key: 'key', label: 'Key', render: (r) => <span className="mono">{`{{contact.${r.key}}}`}</span> }, { key: 'type', label: 'Type' }, { key: 'object', label: 'On' }]}
  fields={[{ key: 'label', label: 'Label', required: true }, { key: 'key', label: 'Key', required: true, hint: 'Lower-case, e.g. budget' }, { key: 'type', label: 'Type', type: 'select', required: true, options: ['text', 'textarea', 'number', 'date', 'select', 'checkbox', 'phone', 'email', 'url'] },
    { key: 'options', label: 'Options (for select)', type: 'list' }, { key: 'object', label: 'On', type: 'select', options: ['contact', 'opportunity'], required: true }, { key: 'position', label: 'Order', type: 'number' }]}
  defaults={{ type: 'text', object: 'contact', position: 0 }} /></div>;

export const CustomValues = () => <div><H title="Custom values" /><p className="muted">Account-wide values for messages and pages, e.g. {'{{custom_values.booking_link}}'}.</p><Resource endpoint="/settings/custom-values" noun="custom value"
  columns={[{ key: 'name', label: 'Name' }, { key: 'key', label: 'Merge field', render: (r) => <span className="mono">{`{{custom_values.${r.key}}}`}</span> }, { key: 'value', label: 'Value' }]}
  fields={[{ key: 'name', label: 'Name', required: true }, { key: 'key', label: 'Key', required: true }, { key: 'value', label: 'Value', type: 'textarea' }]} /></div>;

export const TagsSettings = () => <div><H title="Tags" /><Resource endpoint="/tags" noun="tag" columns={[{ key: 'name', label: 'Tag' }]} fields={[{ key: 'name', label: 'Tag', required: true }]} /></div>;
export const PhoneNumbers = () => <div><H title="Phone numbers" /><p className="muted">Numbers you use with customers. Buying numbers and call routing need a phone provider, which is not connected yet.</p>
  <Resource endpoint="/settings/phone-numbers" noun="number" columns={[{ key: 'number', label: 'Number' }, { key: 'name', label: 'Name' }, { key: 'forward_to', label: 'Forwards to' }, { key: 'is_default', label: 'Default', render: (r) => (r.is_default ? '✓' : '') }]}
    fields={[{ key: 'number', label: 'Number', required: true }, { key: 'name', label: 'Name' }, { key: 'forward_to', label: 'Forward calls to' }, { key: 'is_default', label: 'Default number', type: 'checkbox' }]} /></div>;
export const Domains = () => <div><H title="Domains & URL redirects" /><p className="muted">Domains you point at TeamSight for funnels and websites. Short links are under <Link to="/sites/redirects">Sites › URL redirects</Link>.</p>
  <Resource endpoint="/settings/domains" noun="domain" columns={[{ key: 'domain', label: 'Domain' }, { key: 'verified', label: 'Verified', render: (r) => (r.verified ? '✓' : 'Not yet') }]} fields={[{ key: 'domain', label: 'Domain', required: true }]} /></div>;
export const Webhooks = () => <div><H title="Webhooks" /><p className="muted">TeamSight posts JSON to these addresses when events happen (contact_created, form_submitted, appointment_booked, invoice_paid, stage_changed…). Leave events empty for all.</p>
  <Resource endpoint="/settings/webhooks" noun="webhook" columns={[{ key: 'url', label: 'URL' }, { key: 'events', label: 'Events', render: (r) => r.events.join(', ') || 'All' }, { key: 'active', label: 'On', render: (r) => (r.active ? '✓' : '') }]}
    fields={[{ key: 'url', label: 'URL', required: true }, { key: 'events', label: 'Events', type: 'list' }, { key: 'active', label: 'On', type: 'checkbox' }]} defaults={{ active: true }} /></div>;

export function AuditLogs() {
  const { data } = useLoad<{ items: any[] }>('/settings/audit-logs');
  return <div><H title="Audit logs" />{!data ? <Loading /> : data.items.length === 0 ? <Empty>No changes yet.</Empty> : (
    <div className="table-wrap"><table className="t"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th></tr></thead><tbody>
      {data.items.map((a) => <tr key={a.id}><td className="faint">{dateTime(a.created_at)}</td><td>{a.user_name ?? 'System'}</td><td>{a.action.replace(/_/g, ' ')} {a.entity.replace(/_/g, ' ')}</td><td className="faint">{a.entity_id ?? ''}</td></tr>)}</tbody></table></div>)}</div>;
}

export const _x = { toast, Outlet };
