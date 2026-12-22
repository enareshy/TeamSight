import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, del, patch } from '../lib/api';
import { ago, date, dateTime, money, name } from '../lib/format';
import { useSession } from '../lib/session';
import { Badge, Drawer, Empty, Err, Field, Loading, Modal, Page, Tags, confirmed, toast, useAction, useLoad } from '../components/ui';
import { RecordForm, Resource, UserPicker, type FieldDef } from '../components/resource';

export const CONTACT_TABS = [
  { to: '/contacts', label: 'Smart lists' }, { to: '/contacts/bulk', label: 'Bulk actions' }, { to: '/contacts/tasks', label: 'Tasks' },
  { to: '/contacts/companies', label: 'Companies' }, { to: '/contacts/restore', label: 'Restore' },
];

export const contactFields: FieldDef[] = [
  { key: 'first_name', label: 'First name' }, { key: 'last_name', label: 'Last name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' },
  { key: 'company_name', label: 'Business name' }, { key: 'source', label: 'Source' }, { key: 'type', label: 'Type', type: 'select', options: ['lead', 'customer'], required: true },
  { key: 'tags', label: 'Tags', type: 'list' }, { key: 'date_of_birth', label: 'Date of birth', type: 'date' }, { key: 'assigned_to', label: 'Assigned to', type: 'user' },
  { key: 'address', label: 'Street address' }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'postal_code', label: 'Postal code' }, { key: 'website', label: 'Website' },
  { key: 'dnd', label: 'Do not disturb (no messages on any channel)', type: 'checkbox' },
];

const FILTER_FIELDS = [
  ['tag', 'Tag'], ['source', 'Source'], ['type', 'Type'], ['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['city', 'City'], ['created_after', 'Created after'], ['created_before', 'Created before'], ['assigned_to', 'Assigned user id'],
];

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState(''); const [filename, setFilename] = useState('import.csv'); const [tags, setTags] = useState('');
  const act = useAction();
  return (
    <Modal title="Import contacts" onClose={onClose}>
      <p className="muted">Upload a CSV with a header row. Columns named name, first name, last name, email, phone, company, source, tags and city are picked up. Contacts with the same email or phone are updated, not duplicated.</p>
      <Err msg={act.error} />
      <Field label="CSV file"><input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setFilename(f.name); setCsv(await f.text()); } }} /></Field>
      <Field label="Add these tags to everyone (optional)"><input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. expo-2026, warm" /></Field>
      <button className="btn primary" disabled={!csv || act.busy} onClick={() => act.run(async () => {
        const r = await api('/contacts/import', { body: { csv, filename, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) } });
        toast(`Imported: ${r.created_count} new, ${r.updated_count} updated, ${r.error_count} skipped`); onDone();
      })}>{act.busy ? 'Importing…' : 'Import'}</button>
    </Modal>
  );
}

export function Contacts() {
  const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [list, setList] = useState<number | null>(null);
  const [filters, setFilters] = useState<{ field: string; op: string; value: string }[]>([]);
  const [sel, setSel] = useState<number[]>([]); const [adding, setAdding] = useState(false); const [importing, setImporting] = useState(false);
  const [bulk, setBulk] = useState<string | null>(null);
  const lists = useLoad<{ items: any[] }>('/smart-lists');
  const qs = `/contacts?page=${page}&size=25&q=${encodeURIComponent(q)}${list ? `&smartList=${list}` : ''}${filters.length ? `&filters=${encodeURIComponent(JSON.stringify(filters))}` : ''}`;
  const { data, error, reload } = useLoad<{ items: any[]; total: number }>(qs, [qs]);
  const nav = useNavigate();
  const pages = data ? Math.max(1, Math.ceil(data.total / 25)) : 1;
  const saveList = async () => {
    const n = window.prompt('Name this smart list'); if (!n) return;
    const r = await api('/smart-lists', { body: { name: n, filters } }); await lists.reload(); setList(r.id); setFilters([]); toast('Smart list saved');
  };
  return (
    <Page title="Contacts" tabs={CONTACT_TABS} actions={<>
      <a className="btn" href="/api/contacts/export.csv">Export CSV</a>
      <button className="btn" onClick={() => setImporting(true)}>Import</button>
      <button className="btn primary" onClick={() => setAdding(true)}>Add contact</button></>}>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className={`btn small${list === null ? ' primary' : ''}`} onClick={() => { setList(null); setPage(1); }}>All</button>
        {lists.data?.items.map((l) => <button key={l.id} className={`btn small${list === l.id ? ' primary' : ''}`} onClick={() => { setList(l.id); setPage(1); }}>{l.name}</button>)}
        {list && <button className="btn small ghost" onClick={async () => { if (confirmed('Delete this smart list?')) { await del(`/smart-lists/${list}`); setList(null); lists.reload(); } }}>Delete list</button>}
      </div>
      <div className="card" style={{ marginBottom: 12, padding: 12 }}>
        <div className="row">
          <input className="grow" placeholder="Search name, email, phone or business" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <button className="btn small" onClick={() => setFilters([...filters, { field: 'tag', op: 'is', value: '' }])}>+ Filter</button>
          {filters.length > 0 && <button className="btn small" onClick={saveList}>Save as smart list</button>}
        </div>
        {filters.map((f, i) => (
          <div className="row" key={i} style={{ marginTop: 8 }}>
            <select style={{ width: 180 }} value={f.field} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))}>{FILTER_FIELDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <select style={{ width: 130 }} value={f.op} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))}><option value="is">is</option><option value="is_not">is not</option><option value="contains">contains</option><option value="is_empty">is empty</option><option value="not_empty">is not empty</option></select>
            <input className="grow" type={f.field.startsWith('created') ? 'date' : 'text'} value={f.value} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
            <button className="btn small ghost" onClick={() => setFilters(filters.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
      </div>
      {sel.length > 0 && (
        <div className="notice row">{sel.length} selected
          {['add_tag', 'remove_tag', 'assign', 'add_to_workflow', 'send_sms', 'send_email', 'delete'].map((a) => <button key={a} className="btn small" onClick={() => setBulk(a)}>{a.replace(/_/g, ' ')}</button>)}
          <button className="btn small ghost" onClick={() => setSel([])}>Clear</button></div>
      )}
      <Err msg={error} />
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No contacts here yet. Add one, import a CSV, or share a form.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr>
          <th><input type="checkbox" checked={sel.length === data.items.length} onChange={(e) => setSel(e.target.checked ? data.items.map((c) => c.id) : [])} aria-label="Select all" /></th>
          <th>Name</th><th>Phone</th><th>Email</th><th>Business</th><th>Created</th><th>Last activity</th><th>Tags</th></tr></thead>
          <tbody>{data.items.map((c) => (
            <tr key={c.id} className="click" onClick={() => nav(`/contacts/${c.id}`)}>
              <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} /></td>
              <td><strong>{name(c)}</strong>{c.dnd && <span className="badge bad" style={{ marginLeft: 6 }}>DND</span>}</td><td>{c.phone}</td><td>{c.email}</td><td>{c.company_name}</td>
              <td className="faint">{date(c.created_at)}</td><td className="faint">{ago(c.updated_at)}</td><td><Tags tags={c.tags} /></td></tr>))}
          </tbody></table></div>
      )}
      {data && <div className="row" style={{ marginTop: 10 }}><span className="faint grow">{data.total} contacts</span>
        <button className="btn small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</button><span>{page} / {pages}</span><button className="btn small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
      {adding && <Drawer title="Add contact" onClose={() => setAdding(false)}>
        <RecordForm fields={contactFields} initial={{ type: 'lead', tags: [] }} onSave={async (f) => {
          const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== undefined));
          const c = await api('/contacts', { body }); setAdding(false); nav(`/contacts/${c.id}`);
        }} />
      </Drawer>}
      {importing && <ImportModal onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
      {bulk && <BulkModal action={bulk} ids={sel} onClose={() => setBulk(null)} onDone={() => { setBulk(null); setSel([]); reload(); }} />}
    </Page>
  );
}

function BulkModal({ action, ids, onClose, onDone }: { action: string; ids: number[]; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState<any>(''); const [subject, setSubject] = useState('');
  const wfs = useLoad<{ items: any[] }>(action === 'add_to_workflow' ? '/workflows' : null);
  const act = useAction();
  const go = () => act.run(async () => { const r = await api('/contacts/bulk', { body: { ids, action, value, subject } }); toast(`Done for ${r.count} contacts`); onDone(); });
  return (
    <Modal title={`${action.replace(/_/g, ' ')} · ${ids.length} contacts`} onClose={onClose}>
      <Err msg={act.error} />
      {(action === 'add_tag' || action === 'remove_tag') && <Field label="Tag"><input value={value} onChange={(e) => setValue(e.target.value)} /></Field>}
      {action === 'assign' && <Field label="Assign to"><UserPicker value={value || null} onChange={setValue} /></Field>}
      {action === 'add_to_workflow' && <Field label="Workflow"><select value={value} onChange={(e) => setValue(Number(e.target.value))}><option value="">Choose…</option>{wfs.data?.items.map((w) => <option key={w.id} value={w.id}>{w.name}{w.status !== 'published' ? ' (draft)' : ''}</option>)}</select></Field>}
      {action === 'send_email' && <Field label="Subject"><input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>}
      {(action === 'send_sms' || action === 'send_email') && <Field label="Message" hint="You can use {{contact.first_name}} and {{location.name}}."><textarea value={value} onChange={(e) => setValue(e.target.value)} /></Field>}
      {action === 'delete' && <p>Deleted contacts can be brought back from the Restore tab.</p>}
      <button className="btn primary" disabled={act.busy} onClick={go}>{action === 'delete' ? 'Delete' : 'Apply'}</button>
    </Modal>
  );
}

export function ContactDetail() {
  const { id } = useParams();
  const { data, error, reload } = useLoad<any>(`/contacts/${id}`, [id]);
  const [editing, setEditing] = useState(false); const [note, setNote] = useState(''); const [task, setTask] = useState('');
  const [wf, setWf] = useState('');
  const wfs = useLoad<{ items: any[] }>('/workflows');
  const fields = useLoad<{ items: any[] }>('/settings/custom-fields');
  const nav = useNavigate();
  const { me } = useSession();
  if (error) return <Err msg={error} />;
  if (!data) return <Loading />;
  const c = data.contact;
  const custom = (fields.data?.items ?? []).filter((f) => f.object === 'contact');
  const openConv = async () => { const r = await api('/conversations/for-contact', { body: { contactId: c.id } }); nav(`/conversations?c=${r.id}`); };
  return (
    <Page title={c.name} actions={<>
      <button className="btn" onClick={openConv}>Message</button>
      <a className="btn" href={`${me?.businessViewUrl}/contacts`} target="_blank" rel="noreferrer" title="Opens the CRM screen in BusinessView">Open in BusinessView</a>
      <button className="btn primary" onClick={() => setEditing(true)}>Edit</button></>}>
      <div className="grid3" style={{ alignItems: 'start' }}>
        <div className="card">
          <p><Badge value={c.type} /> {c.dnd && <span className="badge bad">Do not disturb</span>}</p>
          <p>{c.email}<br />{c.phone}</p>
          {c.company_name && <p className="muted">{c.company_name}</p>}
          <p><Tags tags={c.tags} /></p>
          <p className="faint">Source: {c.source ?? '—'} · Created {date(c.created_at)}</p>
          {c.date_of_birth && <p className="faint">Birthday {date(c.date_of_birth)}</p>}
          {custom.length > 0 && <><h3>Custom fields</h3>{custom.map((f) => <p key={f.id} className="faint">{f.label}: <span style={{ color: 'var(--text)' }}>{String(c.custom?.[f.key] ?? '—')}</span></p>)}</>}
          <h3 style={{ marginTop: 14 }}>Add to workflow</h3>
          <div className="row"><select className="grow" value={wf} onChange={(e) => setWf(e.target.value)}><option value="">Choose…</option>{wfs.data?.items.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            <button className="btn small" disabled={!wf} onClick={async () => { try { await api(`/contacts/${c.id}/workflows`, { body: { workflowId: Number(wf) } }); toast('Added'); reload(); } catch (e) { toast((e as Error).message); } }}>Add</button></div>
          {data.workflows.map((r: any) => <p key={r.id} className="faint">{r.name} · <Badge value={r.status} /></p>)}
        </div>
        <div className="card">
          <h2>Activity</h2>
          <div className="row" style={{ marginBottom: 10 }}><input className="grow" placeholder="Write a note" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="btn small" disabled={!note.trim()} onClick={async () => { await api(`/contacts/${c.id}/notes`, { body: { body: note } }); setNote(''); reload(); }}>Save note</button></div>
          {data.notes.map((n: any) => <div key={n.id} className="card" style={{ padding: 10, marginBottom: 8 }}><p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{n.body}</p><span className="faint">{n.user_name} · {ago(n.created_at)}</span></div>)}
          {data.activities.map((a: any) => <div key={a.id} className="row" style={{ padding: '5px 0', borderBottom: '1px solid var(--line)' }}><span className="grow">{a.text}</span><span className="faint">{ago(a.created_at)}</span></div>)}
        </div>
        <div>
          <div className="card"><h2>Tasks</h2>
            <div className="row" style={{ marginBottom: 8 }}><input className="grow" placeholder="New task" value={task} onChange={(e) => setTask(e.target.value)} />
              <button className="btn small" disabled={!task.trim()} onClick={async () => { await api('/tasks', { body: { title: task, contact_id: c.id, due_at: new Date(Date.now() + 86400000).toISOString() } }); setTask(''); reload(); }}>Add</button></div>
            {data.tasks.length === 0 ? <p className="faint">No tasks.</p> : data.tasks.map((t: any) => (
              <label key={t.id} className="row" style={{ padding: '4px 0' }}><input type="checkbox" checked={!!t.done_at} onChange={async (e) => { await patch(`/tasks/${t.id}`, { done: e.target.checked }); reload(); }} />
                <span className="grow" style={{ textDecoration: t.done_at ? 'line-through' : 'none' }}>{t.title}</span><span className="faint">{date(t.due_at)}</span></label>))}
          </div>
          <div className="card"><h2>Opportunities</h2>{data.opportunities.length === 0 ? <p className="faint">None.</p> : data.opportunities.map((o: any) => <p key={o.id}>{o.name} · {o.stage_name} · {money(o.value)} <Badge value={o.status} /></p>)}
            <Link className="btn small" to={`/opportunities?new=${c.id}`}>Add opportunity</Link></div>
          <div className="card"><h2>Appointments</h2>{data.appointments.length === 0 ? <p className="faint">None.</p> : data.appointments.map((a: any) => <p key={a.id}>{a.calendar_name} · {dateTime(a.start_at)} <Badge value={a.status} /></p>)}</div>
          <div className="card"><h2>Invoices</h2>{data.invoices.length === 0 ? <p className="faint">None.</p> : data.invoices.map((i: any) => <p key={i.id}><Link to={`/payments/${i.id}`}>{i.number}</Link> · {money(i.total)} <Badge value={i.status} /></p>)}
            <Link className="btn small" to={`/payments/new?contact=${c.id}`}>New invoice</Link></div>
          {data.submissions.length > 0 && <div className="card"><h2>Form submissions</h2>{data.submissions.map((s: any) => <p key={s.id} className="faint">{s.name} · {ago(s.created_at)}</p>)}</div>}
        </div>
      </div>
      {editing && <Drawer title="Edit contact" onClose={() => setEditing(false)}>
        <RecordForm fields={[...contactFields, ...custom.map((f): FieldDef => ({ key: `custom.${f.key}`, label: f.label, type: f.type === 'textarea' ? 'textarea' : f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'select' ? 'select' : f.type === 'checkbox' ? 'checkbox' : 'text', options: f.options }))]}
          initial={{ ...c, ...Object.fromEntries(Object.entries(c.custom ?? {}).map(([k, v]) => [`custom.${k}`, v])) }}
          onSave={async (f) => {
            const body: Record<string, any> = { custom: {} };
            for (const [k, v] of Object.entries(f)) { if (k.startsWith('custom.')) body.custom[k.slice(7)] = v; else if (contactFields.some((x) => x.key === k)) body[k] = v; }
            await patch(`/contacts/${c.id}`, body); setEditing(false); reload();
          }}
          onDelete={async () => { await del(`/contacts/${c.id}`); nav('/contacts'); }} />
      </Drawer>}
    </Page>
  );
}

export function Tasks() {
  const [status, setStatus] = useState('open'); const [mine, setMine] = useState(false);
  const { data, reload } = useLoad<{ items: any[] }>(`/tasks?status=${status}${mine ? '&mine=1' : ''}`, [status, mine]);
  const [adding, setAdding] = useState(false);
  return (
    <Page title="Contacts" tabs={CONTACT_TABS} actions={<button className="btn primary" onClick={() => setAdding(true)}>New task</button>}>
      <div className="row" style={{ marginBottom: 10 }}>
        <select style={{ width: 160 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="done">Done</option><option value="">All</option></select>
        <label className="row"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine</label>
      </div>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No tasks.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th /><th>Task</th><th>Contact</th><th>Due</th><th>Assigned</th></tr></thead><tbody>
          {data.items.map((t) => <tr key={t.id}><td><input type="checkbox" checked={!!t.done_at} onChange={async (e) => { await patch(`/tasks/${t.id}`, { done: e.target.checked }); reload(); }} /></td>
            <td>{t.title}{t.body && <div className="faint">{t.body}</div>}</td><td>{t.contact_id ? <Link to={`/contacts/${t.contact_id}`}>{name(t)}</Link> : '—'}</td>
            <td className={t.due_at && !t.done_at && new Date(t.due_at) < new Date() ? 'badge bad' : 'faint'}>{dateTime(t.due_at)}</td><td>{t.assigned_name}</td></tr>)}
        </tbody></table></div>)}
      {adding && <Drawer title="New task" onClose={() => setAdding(false)}>
        <RecordForm fields={[{ key: 'title', label: 'Title', required: true }, { key: 'body', label: 'Details', type: 'textarea' }, { key: 'due_at', label: 'Due', type: 'datetime' }, { key: 'assigned_to', label: 'Assign to', type: 'user' }, { key: 'contact_id', label: 'Contact', type: 'contact' }]}
          initial={{}} onSave={async (f) => { await api('/tasks', { body: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== undefined && v !== '')) }); setAdding(false); reload(); }} />
      </Drawer>}
    </Page>
  );
}

export function Companies() {
  return (
    <Page title="Contacts" tabs={CONTACT_TABS}>
      <Resource endpoint="/companies" noun="company" search columns={[{ key: 'name', label: 'Name' }, { key: 'industry', label: 'Industry' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'website', label: 'Website' }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'industry', label: 'Industry' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'website', label: 'Website' }, { key: 'address', label: 'Address' }]} />
    </Page>
  );
}

export function BulkHistory() {
  const { data, reload } = useLoad<{ items: any[] }>('/imports');
  return (
    <Page title="Contacts" tabs={CONTACT_TABS}>
      <p className="muted">Each import is listed here. Reverting removes the contacts that import created (they can be restored from the Restore tab).</p>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No imports yet. Select contacts on the list to tag, assign, message or delete many at once.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>File</th><th>New</th><th>Updated</th><th>Skipped</th><th>When</th><th /></tr></thead><tbody>
          {data.items.map((i) => <tr key={i.id}><td>{i.filename}</td><td>{i.created_count}</td><td>{i.updated_count}</td><td>{i.error_count}</td><td className="faint">{dateTime(i.created_at)}</td>
            <td>{i.reverted_at ? <span className="faint">Reverted</span> : <button className="btn small" onClick={async () => { if (confirmed('Remove the contacts this import created?')) { await api(`/imports/${i.id}/revert`, { body: {} }); reload(); } }}>Revert</button>}</td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function RestoreContacts() {
  const { data, reload } = useLoad<{ items: any[] }>('/contacts?deleted=1&size=200');
  return (
    <Page title="Contacts" tabs={CONTACT_TABS}>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No deleted contacts.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th /></tr></thead><tbody>
          {data.items.map((c) => <tr key={c.id}><td>{name(c)}</td><td>{c.email}</td><td>{c.phone}</td><td><button className="btn small" onClick={async () => { await api(`/contacts/${c.id}/restore`, { body: {} }); reload(); }}>Restore</button></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}
