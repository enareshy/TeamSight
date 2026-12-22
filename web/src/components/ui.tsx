import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from '../lib/api';

/** Loads `path` and reloads when it changes. `reload()` fetches again. */
export function useLoad<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n === seq.current) { setData(d); setError(''); }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

let toastSet: ((s: string) => void) | null = null;
export function toast(s: string) { toastSet?.(s); }
export function ToastHost() {
  const [msg, setMsg] = useState('');
  useEffect(() => { toastSet = (s) => { setMsg(s); setTimeout(() => setMsg(''), 3200); }; return () => { toastSet = null; }; }, []);
  return msg ? <div className="toast" role="status">{msg}</div> : null;
}

/** Runs an async action, showing its error and a busy state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(async <T,>(fn: () => Promise<T>, done?: string): Promise<T | undefined> => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (done) toast(done);
      return r;
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    } finally { setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

export function Page({ title, actions, children, tabs }: { title: string; actions?: ReactNode; children: ReactNode; tabs?: { to: string; label: string; end?: boolean }[] }) {
  useEffect(() => { document.title = `${title} · TeamSight`; }, [title]);
  return (
    <div>
      <div className="page-head"><h1>{title}</h1><div className="row">{actions}</div></div>
      {tabs && <Tabs items={tabs} />}
      {children}
    </div>
  );
}

export function Tabs({ items }: { items: { to: string; label: string; end?: boolean }[] }) {
  return <nav className="tabs">{items.map((t) => <NavLink key={t.to} to={t.to} end={t.end ?? true} className={({ isActive }) => (isActive ? 'active' : '')}>{t.label}</NavLink>)}</nav>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Drawer({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" style={wide ? { width: 'min(860px,100%)' } : undefined} role="dialog" aria-label={title}>
        <div className="drawer-head"><h2 style={{ margin: 0 }}>{title}</h2><button className="btn ghost small" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="drawer-head"><h2 style={{ margin: 0 }}>{title}</h2><button className="btn ghost small" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

export const Err = ({ msg }: { msg?: string }) => (msg ? <div className="error" role="alert">{msg}</div> : null);
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export const Loading = () => <div className="empty">Loading…</div>;

export function Badge({ value }: { value: string }) {
  const good = ['paid', 'won', 'published', 'confirmed', 'showed', 'sent', 'signed', 'accepted', 'finished', 'connected', 'done', 'active', 'succeeded'];
  const bad = ['lost', 'void', 'cancelled', 'noshow', 'failed', 'declined', 'refunded', 'stopped', 'blocked_dnd', 'failed_no_address'];
  const warn = ['draft', 'scheduled', 'pending', 'waiting', 'partially_paid', 'viewed', 'new', 'open'];
  const cls = good.includes(value) ? 'good' : bad.includes(value) ? 'bad' : warn.includes(value) ? 'warn' : '';
  return <span className={`badge ${cls}`}>{value.replace(/_/g, ' ')}</span>;
}

export function Tags({ tags }: { tags?: string[] | null }) {
  return <>{(tags ?? []).map((t) => <span key={t} className="tag">{t}</span>)}</>;
}

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  return <button className="btn small" type="button" onClick={() => { navigator.clipboard?.writeText(text); toast('Copied'); }}>{label}</button>;
}

export function confirmed(q: string) { return window.confirm(q); }

/** Comma separated text ↔ list. */
export function ListInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState(value.join(', '));
  useEffect(() => { setText(value.join(', ')); }, [value.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  return <input value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => onChange(text.split(',').map((s) => s.trim()).filter(Boolean))} />;
}

export function Bars({ rows }: { rows: { label: string; value: number; text?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return <div className="bars">{rows.map((r) => (
    <div className="bar" key={r.label}><span className="muted" title={r.label}>{r.label}</span><div><div className="fill" style={{ width: `${(r.value / max) * 100}%` }} /></div><span>{r.text ?? r.value}</span></div>
  ))}</div>;
}
