import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { ToastHost } from './ui';

export const NAV: { path: string; label: string; icon: string; module: string; sep?: boolean }[] = [
  { path: '/launchpad', label: 'Launchpad', icon: '🚀', module: 'dashboard' },
  { path: '/dashboard', label: 'Dashboard', icon: '▦', module: 'dashboard' },
  { path: '/conversations', label: 'Conversations', icon: '💬', module: 'conversations' },
  { path: '/calendars', label: 'Calendars', icon: '📅', module: 'calendars' },
  { path: '/contacts', label: 'Contacts', icon: '👥', module: 'contacts' },
  { path: '/opportunities', label: 'Opportunities', icon: '◧', module: 'opportunities' },
  { path: '/payments', label: 'Payments', icon: '₹', module: 'payments' },
  { path: '/ai', label: 'AI Agents', icon: '✦', module: 'ai', sep: true },
  { path: '/marketing', label: 'Marketing', icon: '📣', module: 'marketing' },
  { path: '/automation', label: 'Automation', icon: '⚙', module: 'automation' },
  { path: '/sites', label: 'Sites', icon: '🌐', module: 'sites' },
  { path: '/memberships', label: 'Memberships', icon: '🎓', module: 'memberships' },
  { path: '/media', label: 'Media Storage', icon: '🗂', module: 'media' },
  { path: '/reputation', label: 'Reputation', icon: '★', module: 'reputation' },
  { path: '/reporting', label: 'Reporting', icon: '📈', module: 'reporting' },
  { path: '/mobile', label: 'Mobile App', icon: '📱', module: 'dashboard' },
];

function TopSearch() {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ kind: string; label: string; path: string }[]>([]);
  const nav = useNavigate();
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const t = setTimeout(() => api(`/search?q=${encodeURIComponent(q)}`).then((r) => setItems(r.items)).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="search">
      <input placeholder="Search contacts, opportunities, invoices" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => setTimeout(() => setItems([]), 200)} />
      {items.length > 0 && <div className="search-results">{items.map((i, n) => (
        <a key={n} href={i.path} onClick={(e) => { e.preventDefault(); setQ(''); nav(i.path); }}><span>{i.label}</span><span className="faint">{i.kind}</span></a>))}</div>}
    </div>
  );
}

function Notifications({ count }: { count: number }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const nav = useNavigate();
  const { refresh } = useSession();
  const toggle = async () => {
    if (!open) { setItems((await api('/notifications')).items); await api('/notifications/read', { method: 'POST' }); refresh(); }
    setOpen(!open);
  };
  return (
    <div style={{ position: 'relative' }}>
      <button className="btn ghost" onClick={toggle} aria-label="Notifications">🔔{count > 0 && <span className="badge bad">{count}</span>}</button>
      {open && <div className="search-results" style={{ position: 'absolute', right: 0, top: 44, width: 340, background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 12, padding: 8, zIndex: 40, maxHeight: 420, overflowY: 'auto' }}>
        {items.length === 0 ? <p className="muted" style={{ padding: 8 }}>Nothing new.</p> : items.map((n) => (
          <div key={n.id} style={{ padding: 8, borderBottom: '1px solid var(--line)', cursor: n.link ? 'pointer' : 'default' }} onClick={() => { if (n.link) { setOpen(false); nav(n.link); } }}>
            <strong>{n.title}</strong><div className="muted">{n.body}</div></div>))}
      </div>}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { me, can, logout, refresh } = useSession();
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => setMenu(false), [loc.pathname]);
  if (!me) return null;
  const switchTo = async (id: number) => { await api('/switch-location', { body: { locationId: id } }); await refresh(); nav('/dashboard'); };
  return (
    <div className="shell">
      <aside className={`side${menu ? ' open' : ''}`}>
        <div className="brand"><span className="brand-mark" />TeamSight</div>
        <div className="loc-switch">
          {me.locations.length > 1 ? (
            <select value={me.location.id} onChange={(e) => switchTo(Number(e.target.value))} aria-label="Switch account">
              {me.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          ) : <div className="card" style={{ padding: '8px 10px' }}><strong>{me.location.name}</strong><div className="faint">{me.location.city ?? ''}</div></div>}
        </div>
        <nav className="nav">
          {NAV.filter((n) => can(n.module)).map((n) => (
            <div key={n.path}>
              {n.sep && <div className="sep" />}
              <NavLink to={n.path} className={({ isActive }) => (isActive ? 'active' : '')}><span className="ico">{n.icon}</span>{n.label}</NavLink>
            </div>
          ))}
          {me.menuLinks.length > 0 && <div className="sep" />}
          {me.menuLinks.map((l) => l.open_mode === 'embed'
            ? <NavLink key={l.id} to={`/app-link/${l.id}`}><span className="ico">↗</span>{l.name}</NavLink>
            : <a key={l.id} href={l.url} target={l.open_mode === 'new_tab' ? '_blank' : undefined} rel="noreferrer"><span className="ico">{l.name === 'BusinessView' ? '◆' : '↗'}</span>{l.name}</a>)}
          <div className="sep" />
          {me.agencyAdmin && <NavLink to="/agency"><span className="ico">🏢</span>Sub-accounts</NavLink>}
          <NavLink to="/settings"><span className="ico">⚙</span>Settings</NavLink>
        </nav>
      </aside>
      <div className="main">
        <header className="top">
          <button className="btn ghost small" onClick={() => setMenu(!menu)} aria-label="Menu" style={{ display: window.innerWidth < 900 ? 'inline-flex' : 'none' }}>☰</button>
          <TopSearch />
          <div className="grow" style={{ flex: 1 }} />
          <Notifications count={me.unreadNotifications} />
          <NavLink to="/settings/profile" className="btn ghost">{me.user.name || me.user.email}</NavLink>
          <button className="btn ghost small" onClick={logout}>Sign out</button>
        </header>
        <main className="content">{children}</main>
      </div>
      <ToastHost />
    </div>
  );
}
