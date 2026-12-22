import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, del, patch, put } from '../lib/api';
import { ago, dateTime, name } from '../lib/format';
import { Badge, Copy, Drawer, Empty, Err, Field, ListInput, Loading, Page, confirmed, useAction, useLoad } from '../components/ui';
import { Resource } from '../components/resource';

export const SITE_TABS = [
  { to: '/sites', label: 'Funnels' }, { to: '/sites/websites', label: 'Websites' }, { to: '/sites/forms', label: 'Forms' }, { to: '/sites/surveys', label: 'Surveys' },
  { to: '/sites/quizzes', label: 'Quizzes' }, { to: '/sites/blogs', label: 'Blogs' }, { to: '/sites/chat-widget', label: 'Chat widget' }, { to: '/sites/qr-codes', label: 'QR codes' }, { to: '/sites/redirects', label: 'URL redirects' },
];

function SiteList({ kind }: { kind: 'funnel' | 'website' }) {
  const { data } = useLoad<{ items: any[]; base: string }>(`/sites?kind=${kind}`, [kind]);
  const nav = useNavigate(); const act = useAction();
  return (
    <Page title="Sites" tabs={SITE_TABS} actions={<button className="btn primary" onClick={() => act.run(async () => { const n = window.prompt(`Name the new ${kind}`); if (!n) return; const r = await api('/sites', { body: { kind, name: n } }); nav(`/sites/edit/${r.id}`); })}>New {kind}</button>}>
      <Err msg={act.error} />
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No {kind}s yet. A {kind === 'funnel' ? 'funnel is a short series of pages (opt-in → thank you)' : 'website has a menu across its pages'}.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>{kind === 'funnel' ? 'Steps' : 'Pages'}</th><th>Views</th><th>Status</th><th>Link</th></tr></thead><tbody>
          {data.items.map((s) => <tr key={s.id} className="click" onClick={() => nav(`/sites/edit/${s.id}`)}><td>{s.name}</td><td>{s.pages}</td><td>{s.views}</td><td><Badge value={s.published ? 'published' : 'draft'} /></td>
            <td onClick={(e) => e.stopPropagation()}><Copy text={`${data.base}${s.slug}`} label="Copy link" /></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}
export const Funnels = () => <SiteList kind="funnel" />;
export const Websites = () => <SiteList kind="website" />;

const BLOCKS: Record<string, { label: string; props: Record<string, any> }> = {
  hero: { label: 'Hero', props: { heading: 'Headline', subheading: 'Supporting line', button: 'Get started', buttonLink: '#form' } },
  text: { label: 'Text', props: { text: 'Write something here.' } },
  image: { label: 'Image', props: { url: '', alt: '' } },
  video: { label: 'Video (embed URL)', props: { url: '' } },
  features: { label: 'Features', props: { items: [{ title: 'Feature', text: 'Describe it.' }] } },
  testimonials: { label: 'Testimonials', props: { items: [{ quote: 'They were great.', name: 'A happy customer' }] } },
  pricing: { label: 'Pricing', props: { items: [{ name: 'Basic', price: '₹999', text: 'What is included', link: '' }] } },
  faq: { label: 'FAQ', props: { items: [{ q: 'Question?', a: 'Answer.' }] } },
  cta: { label: 'Call to action', props: { heading: 'Ready?', button: 'Contact us', buttonLink: '#form' } },
  form: { label: 'Form', props: { formId: '' } },
  calendar: { label: 'Booking button', props: { slug: '', label: 'Book a time' } },
  countdown: { label: 'Countdown timer', props: { heading: 'Offer ends in', until: '' } },
  html: { label: 'Custom HTML', props: { html: '' } },
  divider: { label: 'Divider', props: {} },
};
const ITEM_KEYS: Record<string, string[]> = { features: ['title', 'text'], testimonials: ['quote', 'name'], pricing: ['name', 'price', 'text', 'link'], faq: ['q', 'a'] };

function BlockEditor({ b, set, forms, cals }: { b: any; set: (p: any) => void; forms: any[]; cals: any[] }) {
  const p = b.props ?? {};
  if (ITEM_KEYS[b.type]) {
    const keys = ITEM_KEYS[b.type];
    return <div>{(p.items ?? []).map((it: any, i: number) => <div key={i} className="row" style={{ marginBottom: 6 }}>
      {keys.map((k) => <input key={k} className="grow" placeholder={k} value={it[k] ?? ''} onChange={(e) => set({ ...p, items: p.items.map((x: any, j: number) => (j === i ? { ...x, [k]: e.target.value } : x)) })} />)}
      <button className="btn small ghost" onClick={() => set({ ...p, items: p.items.filter((_: any, j: number) => j !== i) })}>✕</button></div>)}
      <button className="btn small" onClick={() => set({ ...p, items: [...(p.items ?? []), Object.fromEntries(keys.map((k) => [k, '']))] })}>+ Item</button></div>;
  }
  if (b.type === 'form') return <select value={p.formId ?? ''} onChange={(e) => set({ ...p, formId: e.target.value })}><option value="">Choose a form…</option>{forms.map((f) => <option key={f.id} value={f.public_id}>{f.name}</option>)}</select>;
  if (b.type === 'calendar') return <div className="row"><select className="grow" value={p.slug ?? ''} onChange={(e) => set({ ...p, slug: e.target.value })}><option value="">Choose a calendar…</option>{cals.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}</select><input className="grow" value={p.label ?? ''} onChange={(e) => set({ ...p, label: e.target.value })} /></div>;
  if (b.type === 'countdown') return <div className="row"><input className="grow" value={p.heading ?? ''} onChange={(e) => set({ ...p, heading: e.target.value })} /><input type="datetime-local" value={p.until ? String(p.until).slice(0, 16) : ''} onChange={(e) => set({ ...p, until: e.target.value })} /></div>;
  return <div>{Object.keys(BLOCKS[b.type]?.props ?? {}).map((k) => (
    <Field key={k} label={k}>{['text', 'html', 'subheading'].includes(k) ? <textarea value={p[k] ?? ''} onChange={(e) => set({ ...p, [k]: e.target.value })} /> : <input value={p[k] ?? ''} onChange={(e) => set({ ...p, [k]: e.target.value })} />}</Field>))}</div>;
}

export function SiteEditor() {
  const { id } = useParams();
  const { data, reload } = useLoad<any>(`/sites/${id}`, [id]);
  const forms = useLoad<{ items: any[] }>('/forms?kind=form'); const cals = useLoad<{ items: any[] }>('/calendars');
  const [pageId, setPageId] = useState<number | null>(null); const [pg, setPg] = useState<any>(null); const [v, setV] = useState(0);
  const act = useAction(); const nav = useNavigate();
  const pages = data?.pages ?? [];
  useEffect(() => { if (data && (!pageId || !pages.some((p: any) => p.id === pageId))) setPageId(pages[0]?.id ?? null); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPg(pages.find((p: any) => p.id === pageId) ?? null); }, [pageId, data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading />;
  const savePage = () => act.run(async () => { await put(`/site-pages/${pg.id}`, { name: pg.name, path: pg.path, blocks: pg.blocks, seo_title: pg.seo_title, seo_description: pg.seo_description }); await reload(); setV(v + 1); }, 'Page saved');
  const setBlock = (i: number, b: any) => setPg({ ...pg, blocks: pg.blocks.map((x: any, j: number) => (j === i ? b : x)) });
  return (
    <Page title={data.name} tabs={SITE_TABS} actions={<>
      <Badge value={data.published ? 'published' : 'draft'} />
      <Copy text={data.url} label="Copy link" />
      <button className="btn primary" onClick={() => act.run(async () => { await patch(`/sites/${id}`, { published: !data.published }); reload(); })}>{data.published ? 'Take offline' : 'Publish'}</button>
      <button className="btn danger" onClick={() => confirmed('Delete this site and its pages?') && act.run(async () => { await del(`/sites/${id}`); nav(data.kind === 'funnel' ? '/sites' : '/sites/websites'); })}>Delete</button></>}>
      <Err msg={act.error} />
      <div className="builder">
        <div className="card">
          <h3>{data.kind === 'funnel' ? 'Steps' : 'Pages'}</h3>
          {pages.map((p: any, i: number) => <div key={p.id}><button className={`btn small${p.id === pageId ? ' primary' : ' ghost'}`} style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 4 }} onClick={() => setPageId(p.id)}>{i + 1}. {p.name} <span className="faint">· {p.views} views</span></button></div>)}
          <button className="btn small" onClick={() => act.run(async () => { const n = window.prompt('Page name'); if (!n) return; const r = await api(`/sites/${id}/pages`, { body: { name: n } }); await reload(); setPageId(r.id); })}>+ Add page</button>
          <h3 style={{ marginTop: 16 }}>Settings</h3>
          <Field label="Own domain (optional)" hint="Point the domain at TeamSight, then add it under Settings › Domains."><input defaultValue={data.domain ?? ''} onBlur={(e) => patch(`/sites/${id}`, { domain: e.target.value || null })} /></Field>
          <Field label="Code for the page head" hint="Tracking pixels and similar."><textarea defaultValue={data.head_code} onBlur={(e) => patch(`/sites/${id}`, { head_code: e.target.value })} /></Field>
        </div>
        {pg ? <div>
          <div className="card">
            <div className="grid2"><Field label="Page name"><input value={pg.name} onChange={(e) => setPg({ ...pg, name: e.target.value })} /></Field><Field label="Address"><input value={pg.path} onChange={(e) => setPg({ ...pg, path: e.target.value })} /></Field>
              <Field label="Search title"><input value={pg.seo_title} onChange={(e) => setPg({ ...pg, seo_title: e.target.value })} /></Field><Field label="Search description"><input value={pg.seo_description} onChange={(e) => setPg({ ...pg, seo_description: e.target.value })} /></Field></div>
            <div className="block-list">{pg.blocks.map((b: any, i: number) => <div key={b.id ?? i} className="blk">
              <div className="row" style={{ marginBottom: 6 }}><strong className="grow">{BLOCKS[b.type]?.label ?? b.type}</strong>
                <button className="btn small ghost" disabled={i === 0} onClick={() => { const bl = [...pg.blocks]; [bl[i - 1], bl[i]] = [bl[i], bl[i - 1]]; setPg({ ...pg, blocks: bl }); }}>↑</button>
                <button className="btn small ghost" onClick={() => setPg({ ...pg, blocks: pg.blocks.filter((_: any, j: number) => j !== i) })}>✕</button></div>
              <BlockEditor b={b} forms={forms.data?.items ?? []} cals={cals.data?.items ?? []} set={(p) => setBlock(i, { ...b, props: p })} />
            </div>)}</div>
            <div className="row"><select style={{ width: 220 }} value="" onChange={(e) => e.target.value && setPg({ ...pg, blocks: [...pg.blocks, { id: `b${Date.now()}`, type: e.target.value, props: structuredClone(BLOCKS[e.target.value].props) }] })}>
              <option value="">+ Add a section…</option>{Object.entries(BLOCKS).map(([k, b]) => <option key={k} value={k}>{b.label}</option>)}</select>
              <button className="btn primary" disabled={act.busy} onClick={savePage}>Save page</button>
              {pages.length > 1 && <button className="btn danger small" onClick={() => confirmed('Delete this page?') && act.run(async () => { await del(`/site-pages/${pg.id}`); setPageId(null); reload(); })}>Delete page</button>}</div>
          </div>
          <div className="card"><div className="row"><h3 className="grow">Preview (after saving)</h3><a className="btn small" href={`/p/s/${data.slug}/${pg.path}?preview=1`} target="_blank" rel="noreferrer">Open</a></div>
            <iframe key={v} title="Preview" className="preview-frame" src={`/p/s/${data.slug}/${pg.path}?preview=1`} sandbox="allow-scripts allow-forms" /></div>
        </div> : <Empty>Add a page.</Empty>}
      </div>
    </Page>
  );
}

function FormList({ kind }: { kind: 'form' | 'survey' | 'quiz' }) {
  const { data } = useLoad<{ items: any[]; base: string }>(`/forms?kind=${kind}`, [kind]);
  const nav = useNavigate(); const act = useAction();
  return (
    <Page title="Sites" tabs={SITE_TABS} actions={<button className="btn primary" onClick={() => act.run(async () => { const n = window.prompt(`Name the new ${kind}`); if (!n) return; const r = await api('/forms', { body: { kind, name: n } }); nav(`/sites/forms/${r.id}`); })}>New {kind}</button>}>
      <Err msg={act.error} />
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No {kind}s yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Views</th><th>Submissions</th><th>Link</th></tr></thead><tbody>
          {data.items.map((f) => <tr key={f.id} className="click" onClick={() => nav(`/sites/forms/${f.id}`)}><td>{f.name}</td><td>{f.views}</td><td>{f.submissions}</td>
            <td onClick={(e) => e.stopPropagation()}><Copy text={`${data.base}${f.public_id}`} label="Copy link" /></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}
export const Forms = () => <FormList kind="form" />;
export const Surveys = () => <FormList kind="survey" />;
export const Quizzes = () => <FormList kind="quiz" />;

const FIELD_TYPES = ['full_name', 'first_name', 'last_name', 'email', 'phone', 'company', 'text', 'textarea', 'number', 'date', 'select', 'radio', 'checkbox', 'consent'];

export function FormBuilder() {
  const { id } = useParams();
  const { data, reload } = useLoad<any>(`/forms/${id}`, [id]);
  const subs = useLoad<{ items: any[] }>(`/forms/${id}/submissions`, [id]);
  const [f, setF] = useState<any>(null); const [tab, setTab] = useState<'build' | 'subs'>('build'); const [v, setV] = useState(0);
  const act = useAction(); const nav = useNavigate();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return <Loading />;
  const setField = (i: number, x: any) => setF({ ...f, fields: f.fields.map((y: any, j: number) => (j === i ? x : y)) });
  const save = () => act.run(async () => { await put(`/forms/${id}`, { kind: f.kind, name: f.name, fields: f.fields, settings: f.settings }); await reload(); setV(v + 1); }, 'Saved');
  return (
    <Page title={f.name} tabs={SITE_TABS} actions={<><Copy text={data.url} label="Copy link" /><Copy text={data.embed} label="Copy embed code" /><button className="btn primary" onClick={save}>Save</button>
      <button className="btn danger" onClick={() => confirmed('Delete this form and its submissions?') && act.run(async () => { await del(`/forms/${id}`); nav('/sites/forms'); })}>Delete</button></>}>
      <div className="tabs"><a href="#b" className={tab === 'build' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setTab('build'); }}>Builder</a><a href="#s" className={tab === 'subs' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setTab('subs'); subs.reload(); }}>Submissions ({subs.data?.items.length ?? 0})</a></div>
      <Err msg={act.error} />
      {tab === 'build' ? <div className="grid2" style={{ alignItems: 'start' }}>
        <div>
          <div className="card">
            <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Heading on the page"><input value={f.settings.heading ?? ''} onChange={(e) => setF({ ...f, settings: { ...f.settings, heading: e.target.value } })} /></Field>
            <div className="grid2"><Field label="Button text"><input value={f.settings.submit_text ?? 'Submit'} onChange={(e) => setF({ ...f, settings: { ...f.settings, submit_text: e.target.value } })} /></Field>
              <Field label="Colour"><input value={f.settings.color ?? '#6d5efc'} onChange={(e) => setF({ ...f, settings: { ...f.settings, color: e.target.value } })} /></Field></div>
            <Field label="Thank-you message"><input value={f.settings.thank_you ?? ''} onChange={(e) => setF({ ...f, settings: { ...f.settings, thank_you: e.target.value } })} /></Field>
            <Field label="Or send people to this URL"><input value={f.settings.redirect_url ?? ''} onChange={(e) => setF({ ...f, settings: { ...f.settings, redirect_url: e.target.value } })} /></Field>
            <Field label="Tag new contacts with"><ListInput value={f.settings.tags ?? []} onChange={(t) => setF({ ...f, settings: { ...f.settings, tags: t } })} /></Field>
            <label className="row"><input type="checkbox" checked={f.settings.notify_team !== false} onChange={(e) => setF({ ...f, settings: { ...f.settings, notify_team: e.target.checked } })} /> Notify the team on each submission</label>
          </div>
          {f.fields.map((x: any, i: number) => <div key={i} className="card" style={{ padding: 12 }}>
            <div className="row"><input className="grow" value={x.label} onChange={(e) => setField(i, { ...x, label: e.target.value })} />
              <select style={{ width: 130 }} value={x.type} onChange={(e) => setField(i, { ...x, type: e.target.value })}>{FIELD_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
              <button className="btn small ghost" onClick={() => setF({ ...f, fields: f.fields.filter((_: any, j: number) => j !== i) })}>✕</button></div>
            <div className="row" style={{ marginTop: 6 }}>
              <span className="faint">key</span><input style={{ width: 140 }} value={x.key} onChange={(e) => setField(i, { ...x, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} />
              <label className="row"><input type="checkbox" checked={x.required} onChange={(e) => setField(i, { ...x, required: e.target.checked })} /> required</label>
              {f.kind !== 'form' && <><span className="faint">step</span><input type="number" style={{ width: 70 }} value={(x.page ?? 0) + 1} onChange={(e) => setField(i, { ...x, page: Math.max(0, Number(e.target.value) - 1) })} /></>}
            </div>
            {['select', 'radio'].includes(x.type) && <Field label="Options"><ListInput value={x.options ?? []} onChange={(o) => setField(i, { ...x, options: o })} /></Field>}
            {f.kind === 'quiz' && ['select', 'radio'].includes(x.type) && <Field label="Points per option" hint="option=points, comma separated">
              <input defaultValue={Object.entries(x.points ?? {}).map(([k, v]) => `${k}=${v}`).join(', ')} onBlur={(e) => setField(i, { ...x, points: Object.fromEntries(e.target.value.split(',').map((s) => s.split('=').map((y) => y.trim())).filter((a) => a.length === 2).map(([k, v]) => [k, Number(v)])) })} /></Field>}
          </div>)}
          <button className="btn small" onClick={() => setF({ ...f, fields: [...f.fields, { key: `field_${f.fields.length + 1}`, label: 'New question', type: 'text', required: false, options: [], placeholder: '', page: 0, points: {} }] })}>+ Field</button>
        </div>
        <div className="card"><div className="row"><h3 className="grow">Preview (after saving)</h3><a className="btn small" href={data.url} target="_blank" rel="noreferrer">Open</a></div><iframe key={v} title="Form preview" className="preview-frame" src={`/p/form/${data.public_id}?embed=1`} /></div>
      </div> : (
        !subs.data ? <Loading /> : subs.data.items.length === 0 ? <Empty>No submissions yet.</Empty> : (
          <div className="table-wrap"><table className="t"><thead><tr><th>When</th><th>Contact</th>{f.kind === 'quiz' && <th>Score</th>}{f.fields.map((x: any) => <th key={x.key}>{x.label}</th>)}</tr></thead><tbody>
            {subs.data.items.map((s) => <tr key={s.id}><td className="faint">{dateTime(s.created_at)}</td><td>{s.contact_id ? <Link to={`/contacts/${s.contact_id}`}>{name(s)}</Link> : '—'}</td>{f.kind === 'quiz' && <td>{s.score}</td>}
              {f.fields.map((x: any) => <td key={x.key}>{String(s.data[x.key] ?? '')}</td>)}</tr>)}
          </tbody></table></div>)
      )}
    </Page>
  );
}

export function Blogs() {
  const base = useLoad<{ base: string }>('/blog-base');
  return (
    <Page title="Sites" tabs={SITE_TABS} actions={base.data && <a className="btn" href={base.data.base} target="_blank" rel="noreferrer">View blog</a>}>
      <Resource endpoint="/blog-posts" noun="post" search columns={[{ key: 'title', label: 'Title' }, { key: 'category', label: 'Category' }, { key: 'status', label: 'Status', render: (r) => <Badge value={r.status} /> }, { key: 'created_at', label: 'Created', render: (r) => ago(r.created_at) }]}
        fields={[{ key: 'title', label: 'Title', required: true }, { key: 'summary', label: 'Summary', type: 'textarea' }, { key: 'body', label: 'Post', type: 'textarea', hint: 'Blank lines start new paragraphs.' }, { key: 'cover_url', label: 'Cover image URL' },
          { key: 'author', label: 'Author' }, { key: 'category', label: 'Category' }, { key: 'status', label: 'Status', type: 'select', options: ['draft', 'published'], required: true }]}
        defaults={{ status: 'draft' }} />
    </Page>
  );
}

export function ChatWidget() {
  const { data, reload } = useLoad<any>('/chat-widget');
  const [s, setS] = useState<any>(null); const act = useAction();
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!s) return <Loading />;
  return (
    <Page title="Sites" tabs={SITE_TABS}>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <Err msg={act.error} />
          <label className="row"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Widget is on</label>
          <Field label="Greeting"><input value={s.heading} onChange={(e) => setS({ ...s, heading: e.target.value })} /></Field>
          <Field label="Colour"><input value={s.color} onChange={(e) => setS({ ...s, color: e.target.value })} /></Field>
          <label className="row"><input type="checkbox" checked={s.ask_phone} onChange={(e) => setS({ ...s, ask_phone: e.target.checked })} /> Ask for a mobile number</label>
          <button className="btn primary" style={{ marginTop: 10 }} onClick={() => act.run(async () => { await put('/chat-widget', s); reload(); }, 'Saved')}>Save</button>
          <h3 style={{ marginTop: 18 }}>Add it to your website</h3><p className="muted">Paste this before the closing body tag. Messages arrive in Conversations.</p>
          <p className="mono">{data.snippet}</p><Copy text={data.snippet} label="Copy code" />
        </div>
        <div className="card"><h3>Preview</h3><iframe title="Chat preview" className="preview-frame" style={{ height: 460 }} src={`/p/chat/${data.snippet.match(/data-account="([^"]+)"/)?.[1]}`} /></div>
      </div>
    </Page>
  );
}

export function QrCodes() {
  const [img, setImg] = useState<any>(null);
  return (
    <Page title="Sites" tabs={SITE_TABS}>
      <Resource endpoint="/qr-codes" noun="QR code" columns={[{ key: 'name', label: 'Name' }, { key: 'target_url', label: 'Goes to' }, { key: 'scans', label: 'Scans' }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'target_url', label: 'Destination URL', required: true, placeholder: 'https://' }]}
        rowActions={(r) => <button className="btn small" onClick={() => setImg(r)}>Show QR</button>} />
      {img && <Drawer title={img.name} onClose={() => setImg(null)}><img alt={`QR code for ${img.name}`} src={`/api/qr-codes/${img.id}/image`} style={{ width: 280, background: '#fff', padding: 10, borderRadius: 12 }} />
        <p className="muted">Scans are counted, and you can change where it goes later without reprinting.</p><a className="btn" href={`/api/qr-codes/${img.id}/image`} download={`${img.name}.svg`}>Download SVG</a></Drawer>}
    </Page>
  );
}

export function Redirects() {
  const base = useLoad<{ base: string }>('/redirects-base');
  return (
    <Page title="Sites" tabs={SITE_TABS}>
      <Resource endpoint="/redirects" noun="short link" columns={[{ key: 'slug', label: 'Short link', render: (r) => `${base.data?.base ?? ''}${r.slug}` }, { key: 'target_url', label: 'Goes to' }, { key: 'hits', label: 'Visits' }]}
        fields={[{ key: 'slug', label: 'Short name', required: true, hint: 'Lower-case letters, numbers and -' }, { key: 'target_url', label: 'Destination URL', required: true }]} />
    </Page>
  );
}
