/**
 * Opens every screen against a running TeamSight (npm run dev) and fails on any crash or failed API call.
 * Run with: SMOKE_URL=http://localhost:5174 npx vitest run src/smoke.test.tsx
 */
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { SessionProvider } from './lib/session';

const BASE = process.env.SMOKE_URL;
const PATHS = ['/launchpad', '/dashboard', '/conversations', '/conversations/manual-actions', '/conversations/snippets', '/conversations/trigger-links', '/conversations/analytics', '/calendars', '/calendars/list', '/calendars/settings',
  '/contacts', '/contacts/bulk', '/contacts/tasks', '/contacts/companies', '/contacts/restore', '/opportunities', '/opportunities/forecast', '/opportunities/pipelines', '/payments', '/payments/estimates', '/payments/subscriptions',
  '/payments/documents', '/payments/transactions', '/payments/products', '/payments/coupons', '/payments/settings', '/payments/new', '/ai', '/ai/knowledge', '/ai/content', '/ai/usage', '/marketing', '/marketing/emails', '/marketing/snippets',
  '/marketing/trigger-links', '/marketing/affiliates', '/marketing/brand-boards', '/marketing/content-ai', '/automation', '/sites', '/sites/websites', '/sites/forms', '/sites/surveys', '/sites/quizzes', '/sites/blogs', '/sites/chat-widget',
  '/sites/qr-codes', '/sites/redirects', '/memberships', '/memberships/courses', '/memberships/communities', '/media', '/reputation', '/reputation/requests', '/reputation/reviews', '/reputation/widgets', '/reporting', '/reporting/appointments',
  '/reporting/calls', '/reporting/agents', '/reporting/revenue', '/mobile', '/agency', '/settings/business', '/settings/profile', '/settings/team', '/settings/pipelines', '/settings/calendars', '/settings/email', '/settings/phone',
  '/settings/whatsapp', '/settings/custom-fields', '/settings/custom-values', '/settings/tags', '/settings/domains', '/settings/integrations', '/settings/businessview', '/settings/menu-links', '/settings/webhooks', '/settings/audit', '/settings/brand'];

describe.skipIf(!BASE)('every screen against a running server', () => {
  it('renders without errors', async () => {
    let cookie = '';
    const failures: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = `${BASE}${String(input)}`;
      const r = await realFetch(url, { ...init, headers: { ...(init?.headers as any), cookie }, redirect: 'manual' });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      if (r.status >= 400 && !String(input).endsWith('/me')) failures.push(`${r.status} ${init?.method ?? 'GET'} ${String(input)}`);
      return r;
    }) as typeof fetch;
    await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Smoke', email: `smoke${Date.now()}@example.com`, password: 'password123', businessName: 'Smoke Biz' }) });
    const errs: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { errs.push(String(a[0]).slice(0, 200)); };
    for (const p of PATHS) {
      render(<MemoryRouter initialEntries={[p]}><SessionProvider><App /></SessionProvider></MemoryRouter>);
      await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull(), { timeout: 4000 }).catch(() => failures.push(`still loading ${p}`));
      if (p === '/dashboard') await screen.findByText('New contacts', {}, { timeout: 4000 }).catch(() => failures.push('dashboard did not load data'));
      if (p === '/settings/businessview') await screen.findByText(/Private API token/, {}, { timeout: 4000 }).catch(() => failures.push('businessview page empty'));
      if (screen.queryByText(/This page does not exist/)) failures.push(`no route ${p}`);
      if (screen.queryByText('Sign in')) failures.push(`signed out at ${p}`);
      cleanup();
    }
    console.error = orig;
    globalThis.fetch = realFetch;
    expect([...failures, ...errs.filter((e) => !e.includes('act('))]).toEqual([]);
  }, 120000);
});
