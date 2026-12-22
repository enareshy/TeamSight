import { useEffect, useState, type ReactNode } from 'react';
import { api, del, patch } from '../lib/api';
import { name as contactName } from '../lib/format';
import { Drawer, Empty, Err, Field, ListInput, Loading, confirmed, useAction, useLoad } from './ui';

export interface FieldDef {
  key: string; label: string; hint?: string; required?: boolean;
  type?: 'text' | 'textarea' | 'number' | 'select' | 'checkbox' | 'list' | 'date' | 'datetime' | 'contact' | 'user' | 'multiselect';
  options?: { value: string; label: string }[] | string[];
  placeholder?: string;
}
export interface Column { key: string; label: string; render?: (row: any) => ReactNode }

export interface ResourceProps {
  endpoint: string;
  noun: string;
  columns: Column[];
  fields: FieldDef[];
  defaults?: Record<string, unknown>;
  rowActions?: (row: any, reload: () => void) => ReactNode;
  headerExtra?: ReactNode;
  emptyText?: ReactNode;
  search?: boolean;
  canCreate?: boolean;
  /** Turn the form state into the request body (dates, numbers...). */
  toBody?: (form: Record<string, any>) => Record<string, unknown>;
  listKey?: string;
  onRowClick?: (row: any) => void;
}

const opts = (o: FieldDef['options']) => (o ?? []).map((x) => (typeof x === 'string' ? { value: x, label: x } : x));

export function ContactPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<any[]>([]);
  const [current, setCurrent] = useState<any>(null);
  useEffect(() => { if (value && !current) api(`/contacts/${value}`).then((r) => setCurrent(r.contact)).catch(() => {}); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (q.trim().length < 1) { setItems([]); return; }
    const t = setTimeout(() => api(`/contacts?q=${encodeURIComponent(q)}&size=8`).then((r) => setItems(r.items)).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);
  if (value && current) return <div className="row"><span className="grow">{contactName(current)} <span className="faint">{current.email ?? current.phone}</span></span><button type="button" className="btn small" onClick={() => { setCurrent(null); onChange(null); }}>Change</button></div>;
  return (
    <div>
      <input placeholder="Search contacts by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      {items.map((c) => <div key={c.id}><button type="button" className="btn ghost small" style={{ marginTop: 4 }} onClick={() => { setCurrent(c); onChange(c.id); setQ(''); }}>{contactName(c)} · {c.email ?? c.phone}</button></div>)}
    </div>
  );
}

export function UserPicker({ value, onChange, allowEmpty = true }: { value: number | null | undefined; onChange: (id: number | null) => void; allowEmpty?: boolean }) {
  const { data } = useLoad<{ items: { id: number; name: string; email: string }[] }>('/users');
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {allowEmpty && <option value="">Unassigned</option>}
      {data?.items.map((u) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
    </select>
  );
}

export function FieldInput({ f, value, set }: { f: FieldDef; value: any; set: (v: any) => void }) {
  switch (f.type) {
    case 'textarea': return <textarea value={value ?? ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} rows={6} />;
    case 'number': return <input type="number" step="any" value={value ?? ''} onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))} />;
    case 'checkbox': return <input type="checkbox" checked={!!value} onChange={(e) => set(e.target.checked)} />;
    case 'select': return <select value={value ?? ''} onChange={(e) => set(e.target.value)}>{!f.required && <option value="">—</option>}{opts(f.options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
    case 'multiselect': return <div className="row">{opts(f.options).map((o) => (
      <label key={o.value} className="row" style={{ gap: 5 }}><input type="checkbox" checked={(value ?? []).includes(o.value)} onChange={(e) => set(e.target.checked ? [...(value ?? []), o.value] : (value ?? []).filter((x: string) => x !== o.value))} />{o.label}</label>))}</div>;
    case 'list': return <ListInput value={value ?? []} onChange={set} placeholder={f.placeholder ?? 'Comma separated'} />;
    case 'date': return <input type="date" value={value ? String(value).slice(0, 10) : ''} onChange={(e) => set(e.target.value || null)} />;
    case 'datetime': return <input type="datetime-local" value={value ? toLocalInput(value) : ''} onChange={(e) => set(e.target.value ? new Date(e.target.value).toISOString() : null)} />;
    case 'contact': return <ContactPicker value={value ?? null} onChange={set} />;
    case 'user': return <UserPicker value={value} onChange={set} />;
    default: return <input value={value ?? ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />;
  }
}

export function toLocalInput(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function RecordForm({ fields, initial, onSave, onDelete, saveLabel = 'Save', children }: {
  fields: FieldDef[]; initial: Record<string, any>; onSave: (form: Record<string, any>) => Promise<unknown>; onDelete?: () => Promise<unknown>; saveLabel?: string; children?: ReactNode;
}) {
  const [form, setForm] = useState<Record<string, any>>(initial);
  const { busy, error, run } = useAction();
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(() => onSave(form)); }}>
      <Err msg={error} />
      {fields.map((f) => (
        <Field key={f.key} label={f.label + (f.required ? ' *' : '')} hint={f.hint}>
          <FieldInput f={f} value={form[f.key]} set={(v) => setForm((s) => ({ ...s, [f.key]: v }))} />
        </Field>
      ))}
      {children}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : saveLabel}</button>
        {onDelete && <button type="button" className="btn danger" disabled={busy} onClick={() => confirmed('Delete this for good?') && run(onDelete)}>Delete</button>}
      </div>
    </form>
  );
}

/** A list with a create/edit drawer for any simple record type. */
export function Resource(p: ResourceProps) {
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useLoad<any>(`${p.endpoint}${p.search && q ? `?q=${encodeURIComponent(q)}` : ''}`, [q]);
  const [editing, setEditing] = useState<any | null>(null);
  const rows: any[] = data?.[p.listKey ?? 'items'] ?? [];
  const toBody = p.toBody ?? ((f) => f);
  const blank = { ...Object.fromEntries(p.fields.map((f) => [f.key, f.type === 'list' || f.type === 'multiselect' ? [] : f.type === 'checkbox' ? false : null])), ...(p.defaults ?? {}) };
  const keys = new Set(p.fields.map((x) => x.key));
  // Only the form's own fields go to the server; empty values are left out so server defaults apply.
  const clean = (f: Record<string, any>) => Object.fromEntries(Object.entries(toBody(Object.fromEntries(Object.entries(f).filter(([k]) => keys.has(k))))).filter(([, v]) => v !== null && v !== undefined));
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        {p.search && <input className="grow" style={{ maxWidth: 320 }} placeholder={`Search ${p.noun}s`} value={q} onChange={(e) => setQ(e.target.value)} />}
        <div className="grow" />
        {p.headerExtra}
        {p.canCreate !== false && <button className="btn primary" onClick={() => setEditing({ ...blank })}>New {p.noun}</button>}
      </div>
      <Err msg={error} />
      {loading && !data ? <Loading /> : rows.length === 0 ? <Empty>{p.emptyText ?? `No ${p.noun}s yet.`}</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr>{p.columns.map((c) => <th key={c.key}>{c.label}</th>)}{p.rowActions && <th />}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => (p.onRowClick ? p.onRowClick(r) : setEditing(r))}>
              {p.columns.map((c) => <td key={c.key}>{c.render ? c.render(r) : String(r[c.key] ?? '')}</td>)}
              {p.rowActions && <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>{p.rowActions(r, reload)}</td>}
            </tr>))}
          </tbody></table></div>
      )}
      {editing && (
        <Drawer title={editing.id ? `Edit ${p.noun}` : `New ${p.noun}`} onClose={() => setEditing(null)}>
          <RecordForm fields={p.fields} initial={editing}
            onSave={async (f) => {
              const body = clean(f);
              if (editing.id) await patch(`${p.endpoint}/${editing.id}`, body); else await api(p.endpoint, { body });
              setEditing(null); reload();
            }}
            onDelete={editing.id ? async () => { await del(`${p.endpoint}/${editing.id}`); setEditing(null); reload(); } : undefined} />
        </Drawer>
      )}
    </div>
  );
}
