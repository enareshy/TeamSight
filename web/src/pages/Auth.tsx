import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { Err, Field, useAction } from '../components/ui';

function Frame({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="auth"><div className="card">
      <div className="brand" style={{ padding: '0 0 14px' }}><span className="brand-mark" />TeamSight</div>
      <h1 style={{ marginBottom: 4 }}>{title}</h1>{sub && <p className="muted">{sub}</p>}
      <div style={{ marginTop: 16 }}>{children}</div>
    </div></div>
  );
}

export function Login() {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const { refresh } = useSession(); const nav = useNavigate(); const { busy, error, run } = useAction();
  return (
    <Frame title="Sign in" sub="Your team's conversations, calendars, pipeline and payments.">
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/login', { body: { email, password } }); await refresh(); nav('/dashboard'); }); }}>
        <Err msg={error} />
        <Field label="Email"><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <button className="btn primary" style={{ width: '100%' }} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p style={{ marginTop: 14 }} className="row"><Link to="/forgot">Forgot password?</Link><span className="grow" /><Link to="/signup">Create an account</Link></p>
    </Frame>
  );
}

export function Signup() {
  const [f, setF] = useState({ name: '', email: '', password: '', businessName: '', phone: '' });
  const { refresh } = useSession(); const nav = useNavigate(); const { busy, error, run } = useAction();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Frame title="Create your account" sub="Start with one business. You can add more sub-accounts later.">
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/signup', { body: f }); await refresh(); nav('/launchpad'); }); }}>
        <Err msg={error} />
        <Field label="Your name"><input value={f.name} onChange={set('name')} required /></Field>
        <Field label="Business name"><input value={f.businessName} onChange={set('businessName')} required /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={set('email')} required /></Field>
        <Field label="Mobile (optional)"><input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Password" hint="At least 8 characters."><input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} required /></Field>
        <button className="btn primary" style={{ width: '100%' }} disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p style={{ marginTop: 14 }}>Already have an account? <Link to="/login">Sign in</Link></p>
    </Frame>
  );
}

export function Forgot() {
  const [email, setEmail] = useState(''); const [done, setDone] = useState<{ devLink?: string } | null>(null); const { busy, error, run } = useAction();
  return (
    <Frame title="Reset your password">
      {done ? <><p>If that email has an account, a reset link is on its way.</p>{done.devLink && <p className="notice">Development: <a href={done.devLink}>open the reset link</a></p>}<Link to="/login">Back to sign in</Link></> : (
        <form onSubmit={(e) => { e.preventDefault(); run(async () => setDone(await api('/auth/forgot', { body: { email } }))); }}>
          <Err msg={error} />
          <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <button className="btn primary" disabled={busy}>Send reset link</button>
        </form>)}
    </Frame>
  );
}

export function Reset() {
  const [sp] = useSearchParams(); const [password, setPassword] = useState(''); const nav = useNavigate(); const { busy, error, run } = useAction();
  return (
    <Frame title="Choose a new password">
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/auth/reset', { body: { token: sp.get('token'), password } }); nav('/login'); }, 'Password changed. Sign in with it now.'); }}>
        <Err msg={error} />
        <Field label="New password" hint="At least 8 characters."><input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <button className="btn primary" disabled={busy}>Save password</button>
      </form>
    </Frame>
  );
}

export function AcceptInvite() {
  const { token } = useParams(); const [info, setInfo] = useState<any>(null); const [loadErr, setLoadErr] = useState('');
  const [name, setName] = useState(''); const [password, setPassword] = useState('');
  const { refresh } = useSession(); const nav = useNavigate(); const { busy, error, run } = useAction();
  useEffect(() => { api(`/auth/invite/${token}`).then((i) => { setInfo(i); setName(i.name); }).catch((e) => setLoadErr(e.message)); }, [token]);
  if (loadErr) return <Frame title="Invite not found"><p className="muted">This invite was used already or was withdrawn.</p><Link to="/login">Sign in</Link></Frame>;
  if (!info) return null;
  return (
    <Frame title={`Join ${info.location}`} sub={`You were invited as ${info.email}.`}>
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/auth/invite/${token}`, { body: { name, password } }); await refresh(); nav('/dashboard'); }); }}>
        <Err msg={error} />
        {!info.hasAccount && <Field label="Your name"><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>}
        <Field label={info.hasAccount ? 'Your TeamSight password' : 'Choose a password'}><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <button className="btn primary" disabled={busy}>Join</button>
      </form>
    </Frame>
  );
}
