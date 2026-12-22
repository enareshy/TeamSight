import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, signup } from './helpers.js';
import { tick } from '../src/runner.js';
import { query } from '../src/db.js';

describe('accounts', () => {
  it('signs up, signs in and shows the BusinessView menu link', async () => {
    const { agent, email } = await signup();
    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('admin');
    expect(me.body.menuLinks.map((l: any) => l.name)).toContain('BusinessView');
    expect(me.body.menuLinks[0].url).toBe('http://bv.test');
    const bad = await request(app).post('/api/auth/login').send({ email, password: 'nope-nope' });
    expect(bad.status).toBe(401);
    const ok = await request(app).post('/api/auth/login').send({ email, password: 'password123' });
    expect(ok.status).toBe(200);
  });

  it('keeps users out of areas their role does not open', async () => {
    const { agent } = await signup();
    const inv = await agent.post('/api/settings/invites').send({ email: 'staff@example.com', name: 'Staff', role: 'user', permissions: { payments: false } });
    expect(inv.status).toBe(201);
    const staff = request.agent(app);
    const t = inv.body.link.split('/invite/')[1];
    expect((await staff.post(`/api/auth/invite/${t}`).send({ name: 'Staff', password: 'password123' })).status).toBe(200);
    expect((await staff.get('/api/contacts')).status).toBe(200);
    expect((await staff.get('/api/invoices')).status).toBe(403);
    expect((await staff.get('/api/settings/users')).status).toBe(403);
  });
});

describe('contacts and workflows', () => {
  it('runs a published workflow with a wait when a contact is created', async () => {
    const { agent } = await signup();
    const wf = await agent.post('/api/workflows').send({ recipe: 'new_lead' });
    expect(wf.status).toBe(201);
    expect((await agent.post(`/api/workflows/${wf.body.id}/status`).send({ status: 'published' })).status).toBe(200);
    const c = await agent.post('/api/contacts').send({ first_name: 'Asha', email: 'asha@example.com', phone: '9876543210', tags: ['vip'] });
    expect(c.status).toBe(201);
    const runs = await agent.get(`/api/workflows/${wf.body.id}/runs`);
    expect(runs.body.items[0].status).toBe('waiting');
    expect(runs.body.items[0].logs[0].message).toMatch(/sms/);
    await query(`UPDATE workflow_runs SET resume_at = now() - interval '1 minute'`);
    await tick();
    const after = await agent.get(`/api/workflows/${wf.body.id}/runs`);
    expect(after.body.items[0].status).toBe('finished');
    const detail = await agent.get(`/api/contacts/${c.body.id}`);
    expect(detail.body.tasks[0].title).toBe('Call Asha');
    const conv = await agent.get('/api/conversations?tab=all');
    expect(conv.body.items).toHaveLength(1);
  });

  it('imports a CSV, filters by smart list and reverts the import', async () => {
    const { agent } = await signup();
    const csv = 'Name,Email,Phone,Tags\nRavi Kumar,ravi@example.com,9000000001,lead;hot\nMeena S,meena@example.com,9000000002,cold\n';
    const imp = await agent.post('/api/contacts/import').send({ csv, filename: 'leads.csv' });
    expect(imp.body.created_count).toBe(2);
    const sl = await agent.post('/api/smart-lists').send({ name: 'Hot', filters: [{ field: 'tag', op: 'is', value: 'hot' }] });
    const list = await agent.get(`/api/contacts?smartList=${sl.body.id}`);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].first_name).toBe('Ravi');
    await agent.post(`/api/imports/${imp.body.id}/revert`);
    expect((await agent.get('/api/contacts')).body.total).toBe(0);
  });
});

describe('public pages', () => {
  it('books through the public calendar page', async () => {
    const { agent } = await signup();
    const all = { sun: [['00:00', '23:30']], mon: [['00:00', '23:30']], tue: [['00:00', '23:30']], wed: [['00:00', '23:30']], thu: [['00:00', '23:30']], fri: [['00:00', '23:30']], sat: [['00:00', '23:30']] };
    const cal = await agent.post('/api/calendars').send({ name: 'Discovery call', availability: all, min_notice_hours: 0 });
    expect(cal.status).toBe(201);
    const page = await request(app).get(`/p/book/${cal.body.slug}`);
    expect(page.status).toBe(200);
    const slots = await agent.get(`/api/calendars/${cal.body.id}/slots?days=2`);
    const first = Object.values(slots.body.slots).flat()[0] as string;
    expect(first).toBeTruthy();
    const post = await request(app).post(`/p/book/${cal.body.slug}`).type('form').send({ name: 'Kiran Rao', email: 'kiran@example.com', slot: first });
    expect(post.status).toBe(303);
    const appts = await agent.get('/api/appointments');
    expect(appts.body.items).toHaveLength(1);
    const again = await request(app).post(`/p/book/${cal.body.slug}`).type('form').send({ name: 'Other', email: 'o@example.com', slot: first });
    expect(again.status).toBe(409);
  });

  it('turns a form submission into a contact and starts the form workflow', async () => {
    const { agent } = await signup();
    const form = await agent.post('/api/forms').send({ name: 'Contact us' });
    const wf = await agent.post('/api/workflows').send({ recipe: 'form_to_pipeline' });
    await agent.post(`/api/workflows/${wf.body.id}/status`).send({ status: 'published' });
    const res = await request(app).post(`/p/form/${form.body.public_id}`).type('form').send({ f_full_name: 'Neha Jain', f_email: 'neha@example.com', f_message: 'Need a quote' });
    expect(res.status).toBe(200);
    const opps = await agent.get('/api/opportunities');
    expect(opps.body.items[0].name).toBe('Neha Jain (form)');
    const subs = await agent.get(`/api/forms/${form.body.id}/submissions`);
    expect(subs.body.items[0].data.message).toBe('Need a quote');
  });
});

describe('payments', () => {
  it('creates, sends and collects an invoice', async () => {
    const { agent } = await signup();
    const c = await agent.post('/api/contacts').send({ first_name: 'Dev', email: 'dev@example.com' });
    const inv = await agent.post('/api/invoices').send({ contact_id: c.body.id, items: [{ name: 'Website', qty: 1, price: 1000, tax_percent: 18 }] });
    expect(inv.body.total).toBe(1180);
    expect(inv.body.number).toBe('INV-0001');
    const sent = await agent.post(`/api/invoices/${inv.body.id}/send`).send({});
    expect(sent.body.status).toBe('sent');
    expect((await request(app).get(`/p/invoice/${inv.body.token}`)).status).toBe(200);
    const part = await agent.post(`/api/invoices/${inv.body.id}/payments`).send({ amount: 180, method: 'upi' });
    expect(part.body.status).toBe('partially_paid');
    const full = await agent.post(`/api/invoices/${inv.body.id}/payments`).send({ amount: 1000 });
    expect(full.body.status).toBe('paid');
    expect((await agent.post(`/api/invoices/${inv.body.id}/payments`).send({ amount: 1 })).status).toBe(409);
  });
});

describe('BusinessView connection', () => {
  it('lets BusinessView read contacts with the private token', async () => {
    const { agent } = await signup();
    await agent.post('/api/contacts').send({ first_name: 'Anil', email: 'anil@example.com' });
    const api = await agent.get('/api/settings/api');
    const tok = await agent.post('/api/settings/api/token');
    expect(tok.body.token).toMatch(/^ts_pit_/);
    const list = await request(app).get('/api/v1/contacts').set('Authorization', `Bearer ${tok.body.token}`).set('X-Location-Id', api.body.locationId);
    expect(list.status).toBe(200);
    expect(list.body.contacts[0].email).toBe('anil@example.com');
    expect((await request(app).get('/api/v1/contacts').set('Authorization', 'Bearer wrong')).status).toBe(401);
  });
});
