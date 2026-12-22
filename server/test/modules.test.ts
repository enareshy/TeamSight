import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, signup } from './helpers.js';
import { tick } from '../src/runner.js';
import { query } from '../src/db.js';

describe('every module answers', () => {
  it('lists, creates and reports without errors', async () => {
    const { agent } = await signup();
    const ok = async (p: Promise<request.Response>, status = 200) => { const r = await p; if (r.status !== status) throw new Error(`${r.req.method} ${r.req.path} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
    for (const path of ['/api/launchpad', '/api/dashboard', '/api/dashboard?pipeline=1', '/api/conversations', '/api/conversations-analytics', '/api/manual-actions', '/api/templates', '/api/trigger-links', '/api/calendars', '/api/appointments', '/api/blocked-slots',
      '/api/contacts', '/api/tasks', '/api/companies', '/api/smart-lists', '/api/imports', '/api/pipelines', '/api/opportunities', '/api/opportunities-forecast', '/api/invoices', '/api/invoices?kind=estimate', '/api/subscriptions',
      '/api/transactions', '/api/products', '/api/coupons', '/api/documents', '/api/campaigns', '/api/social-posts', '/api/affiliates', '/api/affiliate-referrals', '/api/brand-boards', '/api/workflows', '/api/workflows/catalog',
      '/api/sites', '/api/sites?kind=website', '/api/forms', '/api/blog-posts', '/api/qr-codes', '/api/redirects', '/api/chat-widget', '/api/media', '/api/courses', '/api/communities', '/api/portal', '/api/reviews', '/api/review-requests',
      '/api/reputation/overview', '/api/ai-agents', '/api/kb', '/api/ai-status', '/api/reports/attribution', '/api/reports/appointments', '/api/reports/calls', '/api/reports/agents', '/api/reports/revenue', '/api/search?q=ab',
      '/api/settings/users', '/api/settings/menu-links', '/api/settings/api', '/api/settings/integrations', '/api/settings/audit-logs', '/api/settings/custom-fields', '/api/settings/custom-values', '/api/settings/phone-numbers',
      '/api/settings/domains', '/api/settings/webhooks', '/api/tags', '/api/users', '/api/notifications', '/api/agency/locations']) await ok(agent.get(path));

    const c = await ok(agent.post('/api/contacts').send({ first_name: 'Lata', email: 'lata@example.com', phone: '9811111111', date_of_birth: '1990-05-05' }), 201);
    // Marketing
    const camp = await ok(agent.post('/api/campaigns').send({ name: 'Diwali', subject: 'Offer', body: 'Hi {{contact.first_name}}', audience: { all: true } }), 201);
    expect((await ok(agent.get(`/api/campaigns/${camp.id}/audience`))).count).toBe(1);
    expect((await ok(agent.post(`/api/campaigns/${camp.id}/send`).send({}))).sent).toBe(1);
    await ok(agent.post('/api/social-posts').send({ content: 'Hello', platforms: ['facebook'], status: 'scheduled', scheduled_at: new Date(Date.now() - 1000).toISOString() }), 201);
    await tick();
    expect((await ok(agent.get('/api/social-posts'))).items[0].status).toBe('published');
    expect((await ok(agent.post('/api/content-ai').send({ kind: 'email', brief: 'New store opening' }))).source).toBe('template');
    // Sites
    const site = await ok(agent.post('/api/sites').send({ kind: 'website', name: 'Main site' }), 201);
    const full = await ok(agent.get(`/api/sites/${site.id}`));
    await ok(agent.patch(`/api/sites/${site.id}`).send({ published: true }));
    const pg = await request(app).get(`/p/s/${site.slug}/about`);
    expect(pg.status).toBe(200);
    expect(pg.headers['content-security-policy']).toContain('sandbox');
    await ok(agent.put(`/api/site-pages/${full.pages[0].id}`).send({ name: 'Home', path: 'home', blocks: [{ type: 'hero', props: { heading: 'Welcome' } }, { type: 'faq', props: { items: [{ q: 'Q', a: 'A' }] } }] }));
    expect((await request(app).get(`/p/s/${site.slug}`)).text).toContain('Welcome');
    const qr = await ok(agent.post('/api/qr-codes').send({ name: 'Flyer', target_url: 'https://example.com' }), 201);
    expect((await agent.get(`/api/qr-codes/${qr.id}/image`)).status).toBe(200);
    expect((await request(app).get(`/p/q/${qr.slug}`)).status).toBe(302);
    await ok(agent.post('/api/blog-posts').send({ title: 'First post', body: 'Hello', status: 'published' }), 201);
    const blog = await ok(agent.get('/api/blog-base'));
    expect((await request(app).get(new URL(blog.base).pathname + '/first-post')).status).toBe(200);
    const media = await ok(agent.post('/api/media').send({ name: 'a.png', mime: 'image/png', data: Buffer.from('png').toString('base64') }), 201);
    expect((await request(app).get(`/p/m/${media.public_id}`)).status).toBe(200);
    const w = await ok(agent.get('/api/chat-widget'));
    const acct = w.snippet.match(/data-account="([^"]+)"/)[1];
    expect((await request(app).post(`/p/chat/${acct}`).type('form').send({ name: 'Visitor', phone: '9822222222', message: 'Hi there' })).status).toBe(303);
    expect((await ok(agent.get('/api/conversations?tab=unread'))).items).toHaveLength(1);
    // Memberships
    const course = await ok(agent.post('/api/courses').send({ title: 'Basics', published: true }), 201);
    const lesson = await ok(agent.post(`/api/courses/${course.id}/lessons`).send({ title: 'Lesson 1', body: 'Read this' }), 201);
    const access = await ok(agent.post(`/api/courses/${course.id}/members`).send({ contactId: c.id }), 201);
    expect((await request(app).get(`/p/learn/${access.token}`)).text).toContain('Lesson 1');
    await request(app).post(`/p/learn/${access.token}`).type('form').send({ lesson: String(lesson.id) });
    expect((await ok(agent.get(`/api/courses/${course.id}/members`))).items[0].done).toBe(1);
    const com = await ok(agent.post('/api/communities').send({ name: 'Members' }), 201);
    await ok(agent.post(`/api/communities/${com.id}/posts`).send({ body: 'Welcome all' }), 201);
    // Reputation
    await ok(agent.patch('/api/settings/business').send({ google_review_url: 'https://g.page/r/example' }));
    await ok(agent.post('/api/review-requests').send({ contactIds: [c.id] }));
    const rr = (await query('SELECT token FROM review_requests LIMIT 1 OFFSET 0')).rows.at(-1);
    expect((await request(app).get(`/p/review/${rr.token}?rating=5`)).status).toBe(303);
    expect((await request(app).post(`/p/review/${rr.token}`).type('form').send({ name: 'Lata', body: 'Could be better', rating: '3' })).status).toBe(200);
    expect((await ok(agent.get('/api/reputation/overview'))).reviews).toBe(1);
    // Payments extras
    const prod = await ok(agent.post('/api/products').send({ name: 'Audit', price: 500, tax_percent: 18 }), 201);
    await ok(agent.post('/api/coupons').send({ code: 'TEN', percent_off: 10 }), 201);
    const buy = await request(app).post(`/p/buy/${prod.id}`).type('form').send({ name: 'Buyer', email: 'buyer@example.com', coupon: 'ten' });
    expect(buy.status).toBe(303);
    const est = await ok(agent.post('/api/invoices').send({ kind: 'estimate', contact_id: c.id, items: [{ name: 'Work', qty: 2, price: 100 }] }), 201);
    await ok(agent.post(`/api/invoices/${est.id}/send`).send({}));
    await request(app).post(`/p/invoice/${est.token}/accept`);
    expect((await ok(agent.post(`/api/invoices/${est.id}/convert`).send({}), 201)).number).toMatch(/INV-/);
    const doc = await ok(agent.post('/api/documents').send({ title: 'Agreement', body: 'Terms', contact_id: c.id }), 201);
    await ok(agent.post(`/api/documents/${doc.id}/send`).send({}));
    await request(app).post(`/p/doc/${doc.token}`).type('form').send({ name: 'Lata', agree: 'yes' });
    expect((await ok(agent.get(`/api/documents/${doc.id}`))).status).toBe('signed');
    // Automation: birthday and if/else
    const wf = await ok(agent.post('/api/workflows').send({ name: 'Tagger', triggers: [{ type: 'tag_added', filter: { tag: 'vip' } }], steps: [{ type: 'if_tag', config: { tag: 'gold', else: 'end' } }, { type: 'add_tag', config: { tag: 'never' } }] }), 201);
    await ok(agent.post(`/api/workflows/${wf.id}/status`).send({ status: 'published' }));
    await ok(agent.patch(`/api/contacts/${c.id}`).send({ tags: ['vip'] }));
    expect((await ok(agent.get(`/api/contacts/${c.id}`))).contact.tags).toEqual(['vip']);
    // Calendar + appointments + reports
    const cal = await ok(agent.post('/api/calendars').send({ name: 'Visit' }), 201);
    await ok(agent.post('/api/appointments').send({ calendar_id: cal.id, contact_id: c.id, start_at: new Date().toISOString(), force: true }), 201);
    await ok(agent.post('/api/blocked-slots').send({ title: 'Holiday', start_at: new Date().toISOString(), end_at: new Date(Date.now() + 3600e3).toISOString() }), 201);
    expect((await ok(agent.get('/api/reports/appointments'))).byStatus.length).toBe(1);
    // Agency
    await ok(agent.post('/api/agency/locations').send({ name: 'Second branch' }), 201);
    const me = await ok(agent.get('/api/me'));
    expect(me.locations).toHaveLength(2);
    await ok(agent.post('/api/switch-location').send({ locationId: me.locations.find((l: any) => l.name === 'Second branch').id }));
    expect((await ok(agent.get('/api/me'))).location.name).toBe('Second branch');
    expect((await ok(agent.get('/api/contacts'))).total).toBe(0);
  });
});
