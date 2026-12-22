import { Router } from 'express';
import { z } from 'zod';
import { one, query } from '../db.js';
import { audit, gate } from '../auth.js';
import { h, idParam, loc, found } from '../http.js';
import { ACTIONS, TRIGGERS, enroll } from '../automation.js';
import { HttpError } from '../util.js';
import { str } from '../crud.js';

const stepSchema = z.object({ id: z.string().optional(), type: z.enum(ACTIONS), config: z.record(z.any()).default({}) });
const triggerSchema = z.object({ type: z.string(), filter: z.record(z.any()).default({}) });
const body = z.object({
  name: str(160).min(1), folder: str(80).default(''), triggers: z.array(triggerSchema).default([]), steps: z.array(stepSchema).default([]),
  allow_reentry: z.boolean().default(false), stop_on_reply: z.boolean().default(false),
});

/** Ready-made workflows people can start from. */
export const RECIPES = [
  {
    key: 'new_lead', name: 'New lead follow-up', description: 'Text and email new contacts, then remind the team to call.',
    triggers: [{ type: 'contact_created', filter: {} }],
    steps: [
      { type: 'send_sms', config: { body: 'Hi {{contact.first_name}}, thanks for reaching out to {{location.name}}! How can we help?' } },
      { type: 'wait', config: { amount: 1, unit: 'days' } },
      { type: 'send_email', config: { subject: 'Following up from {{location.name}}', body: 'Hi {{contact.first_name}},\n\nJust checking in. Would you like to book a quick call?\n\n{{location.name}}' } },
      { type: 'create_task', config: { title: 'Call {{contact.first_name}}', due_in_days: 1 } },
    ],
  },
  {
    key: 'appointment_reminder', name: 'Appointment confirmation', description: 'Confirm each booking and add the contact to the pipeline.',
    triggers: [{ type: 'appointment_booked', filter: {} }],
    steps: [
      { type: 'send_sms', config: { body: 'Hi {{contact.first_name}}, your appointment with {{location.name}} is confirmed. Reply here if you need to change it.' } },
      { type: 'create_opportunity', config: { name: '{{contact.name}}' } },
      { type: 'add_tag', config: { tag: 'booked' } },
    ],
  },
  {
    key: 'review_after_payment', name: 'Review request after payment', description: 'Ask paying customers for a review two days later.',
    triggers: [{ type: 'invoice_paid', filter: {} }],
    steps: [{ type: 'wait', config: { amount: 2, unit: 'days' } }, { type: 'send_review_request', config: { channel: 'sms' } }],
  },
  {
    key: 'form_to_pipeline', name: 'Form lead to pipeline', description: 'Put every form lead in the pipeline and tell the team.',
    triggers: [{ type: 'form_submitted', filter: {} }],
    steps: [
      { type: 'create_opportunity', config: { name: '{{contact.name}} (form)' } },
      { type: 'internal_notification', config: { title: 'New form lead', body: '{{contact.name}} filled in a form.' } },
    ],
  },
  {
    key: 'birthday', name: 'Birthday wishes', description: 'Send a birthday text every year.',
    triggers: [{ type: 'birthday', filter: {} }], allow_reentry: true,
    steps: [{ type: 'send_sms', config: { body: 'Happy birthday {{contact.first_name}}! Wishing you a great year from all of us at {{location.name}}.' } }],
  },
];

export function automationRouter() {
  const r = Router();
  r.use('/workflows', gate('automation'));

  r.get('/workflows/catalog', (_req, res) => res.json({ triggers: TRIGGERS, actions: ACTIONS, recipes: RECIPES }));

  r.get('/workflows', h(async (req, res) => {
    const rows = (await query(`SELECT w.*, (SELECT count(*)::int FROM workflow_runs r WHERE r.workflow_id=w.id) AS enrolled,
        (SELECT count(*)::int FROM workflow_runs r WHERE r.workflow_id=w.id AND r.status IN ('active','waiting')) AS active_runs
      FROM workflows w WHERE w.location_id=$1 ORDER BY w.folder, w.name`, [loc(req)])).rows;
    res.json({ items: rows });
  }));
  r.get('/workflows/:id', h(async (req, res) => {
    res.json(found(await one('SELECT * FROM workflows WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Workflow'));
  }));
  r.post('/workflows', h(async (req, res) => {
    const recipe = typeof req.body?.recipe === 'string' ? RECIPES.find((x) => x.key === req.body.recipe) : null;
    const b = body.parse(recipe ? { name: recipe.name, triggers: recipe.triggers, steps: recipe.steps, allow_reentry: (recipe as any).allow_reentry ?? false } : req.body);
    const w = (await query(`INSERT INTO workflows(location_id, name, folder, triggers, steps, allow_reentry, stop_on_reply) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [loc(req), b.name, b.folder, JSON.stringify(b.triggers), JSON.stringify(b.steps), b.allow_reentry, b.stop_on_reply])).rows[0];
    await audit(req, 'created', 'workflow', w.id);
    res.status(201).json(w);
  }));
  r.put('/workflows/:id', h(async (req, res) => {
    const b = body.parse(req.body);
    const w = found((await query(`UPDATE workflows SET name=$3, folder=$4, triggers=$5, steps=$6, allow_reentry=$7, stop_on_reply=$8, updated_at=now() WHERE id=$1 AND location_id=$2 RETURNING *`,
      [idParam(req), loc(req), b.name, b.folder, JSON.stringify(b.triggers), JSON.stringify(b.steps), b.allow_reentry, b.stop_on_reply])).rows[0], 'Workflow');
    res.json(w);
  }));
  r.post('/workflows/:id/status', h(async (req, res) => {
    const { status } = z.object({ status: z.enum(['draft', 'published']) }).parse(req.body);
    const w = found(await one('SELECT * FROM workflows WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Workflow');
    if (status === 'published' && (!w.triggers.length || !w.steps.length)) throw new HttpError(400, 'Add a trigger and at least one step before publishing.');
    await query('UPDATE workflows SET status=$2, updated_at=now() WHERE id=$1', [w.id, status]);
    await audit(req, status === 'published' ? 'published' : 'unpublished', 'workflow', w.id);
    res.json({ ok: true });
  }));
  r.post('/workflows/:id/copy', h(async (req, res) => {
    const w = found(await one('SELECT * FROM workflows WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Workflow');
    const c = (await query(`INSERT INTO workflows(location_id, name, folder, triggers, steps, allow_reentry, stop_on_reply) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [loc(req), `${w.name} (copy)`, w.folder, JSON.stringify(w.triggers), JSON.stringify(w.steps), w.allow_reentry, w.stop_on_reply])).rows[0];
    res.status(201).json(c);
  }));
  r.delete('/workflows/:id', h(async (req, res) => {
    await query('DELETE FROM workflows WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));
  r.post('/workflows/:id/enroll', h(async (req, res) => {
    const { contactId } = z.object({ contactId: z.number().int() }).parse(req.body);
    found(await one('SELECT id FROM contacts WHERE id=$1 AND location_id=$2', [contactId, loc(req)]), 'Contact');
    const id = await enroll(loc(req), idParam(req), contactId, { manual: true });
    if (!id) throw new HttpError(409, 'This contact already went through this workflow, which does not allow re-entry.');
    res.json({ runId: id });
  }));
  r.get('/workflows/:id/runs', h(async (req, res) => {
    const runs = (await query(`SELECT r.*, c.first_name, c.last_name FROM workflow_runs r JOIN contacts c ON c.id=r.contact_id WHERE r.workflow_id=$1 AND r.location_id=$2 ORDER BY r.id DESC LIMIT 200`, [idParam(req), loc(req)])).rows;
    const logs = runs.length ? (await query('SELECT * FROM workflow_logs WHERE run_id = ANY($1::bigint[]) ORDER BY id', [runs.map((x) => x.id)])).rows : [];
    res.json({ items: runs.map((x) => ({ ...x, logs: logs.filter((l) => l.run_id === x.id) })) });
  }));
  r.post('/workflows/runs/:id/stop', h(async (req, res) => {
    await query(`UPDATE workflow_runs SET status='stopped', updated_at=now() WHERE id=$1 AND location_id=$2 AND status IN ('active','waiting')`, [idParam(req), loc(req)]);
    res.json({ ok: true });
  }));

  return r;
}
