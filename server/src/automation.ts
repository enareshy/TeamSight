/**
 * Workflows: triggers start a contact on a list of steps; "wait" steps pause the run until the
 * background runner picks it up again. Every step writes a line to the run's log.
 */
import { one, query } from './db.js';
import { logActivity } from './contacts-lib.js';
import { mergeFor, notifyTeam, sendMessage } from './messaging.js';
import { token, publicOrigin } from './util.js';

export const TRIGGERS = [
  { type: 'contact_created', label: 'Contact created' },
  { type: 'tag_added', label: 'Tag added to contact', filter: 'tag' },
  { type: 'tag_removed', label: 'Tag removed from contact', filter: 'tag' },
  { type: 'form_submitted', label: 'Form submitted', filter: 'form_id' },
  { type: 'survey_submitted', label: 'Survey or quiz submitted', filter: 'form_id' },
  { type: 'appointment_booked', label: 'Appointment booked', filter: 'calendar_id' },
  { type: 'appointment_status', label: 'Appointment status changed', filter: 'status' },
  { type: 'opportunity_created', label: 'Opportunity created', filter: 'pipeline_id' },
  { type: 'stage_changed', label: 'Pipeline stage changed', filter: 'stage_id' },
  { type: 'opportunity_status', label: 'Opportunity won or lost', filter: 'status' },
  { type: 'invoice_paid', label: 'Invoice paid' },
  { type: 'estimate_accepted', label: 'Estimate accepted' },
  { type: 'document_signed', label: 'Document or contract signed' },
  { type: 'inbound_message', label: 'Customer replied', filter: 'channel' },
  { type: 'trigger_link_clicked', label: 'Trigger link clicked', filter: 'link_id' },
  { type: 'review_received', label: 'Review received' },
  { type: 'birthday', label: 'Birthday reminder' },
  { type: 'course_enrolled', label: 'Enrolled in a course', filter: 'course_id' },
  { type: 'manual', label: 'Added by hand or by another workflow' },
] as const;

export const ACTIONS = [
  'send_sms', 'send_email', 'send_whatsapp', 'internal_notification', 'add_tag', 'remove_tag', 'create_task',
  'create_opportunity', 'move_opportunity', 'update_field', 'assign_user', 'wait', 'if_tag', 'goto',
  'add_to_workflow', 'remove_from_workflow', 'webhook', 'manual_call', 'send_review_request', 'grant_course', 'set_dnd',
] as const;

export interface Step { id?: string; type: (typeof ACTIONS)[number]; config: Record<string, any> }
export interface Trigger { type: string; filter?: Record<string, unknown> }

function matches(trigger: Trigger, event: string, data: Record<string, unknown>) {
  if (trigger.type !== event) return false;
  for (const [k, v] of Object.entries(trigger.filter ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    if (String(data[k] ?? '').toLowerCase() !== String(v).toLowerCase()) return false;
  }
  return true;
}

/** Starts every published workflow whose trigger matches the event. */
export async function emit(locationId: number, event: string, contactId: number | null | undefined, data: Record<string, unknown> = {}) {
  if (!contactId) return [];
  const flows = (await query(`SELECT * FROM workflows WHERE location_id=$1 AND status='published'`, [locationId])).rows;
  const started: number[] = [];
  for (const wf of flows) {
    if (!(wf.triggers as Trigger[]).some((t) => matches(t, event, data))) continue;
    const runId = await enroll(locationId, wf.id, contactId, { event, ...data });
    if (runId) started.push(runId);
  }
  // Outgoing webhooks registered under Settings.
  const hooks = (await query(`SELECT * FROM webhooks WHERE location_id=$1 AND active AND ($2 = ANY(events) OR cardinality(events) = 0)`, [locationId, event])).rows;
  for (const hk of hooks) void postJson(hk.url, { event, contactId, data }).catch(() => {});
  return started;
}

export async function enroll(locationId: number, workflowId: number, contactId: number, context: Record<string, unknown> = {}) {
  const wf = await one('SELECT * FROM workflows WHERE id=$1 AND location_id=$2', [workflowId, locationId]);
  if (!wf) return null;
  if (!wf.allow_reentry) {
    const seen = await one('SELECT 1 FROM workflow_runs WHERE workflow_id=$1 AND contact_id=$2', [workflowId, contactId]);
    if (seen) return null;
  }
  const run = (await query(
    `INSERT INTO workflow_runs(location_id, workflow_id, contact_id, context) VALUES ($1,$2,$3,$4) RETURNING id`,
    [locationId, workflowId, contactId, JSON.stringify(context)])).rows[0];
  await logActivity(locationId, contactId, 'workflow', `Started workflow "${wf.name}"`, { workflowId });
  await advance(run.id);
  return run.id as number;
}

async function log(runId: number, idx: number, type: string, message: string, ok = true) {
  await query('INSERT INTO workflow_logs(run_id, step_index, step_type, message, ok) VALUES ($1,$2,$3,$4,$5)', [runId, idx, type, message, ok]);
}

async function postJson(url: string, body: unknown) {
  if (!/^https?:\/\//.test(url)) throw new Error('Webhook URL must start with http(s)://');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    return r.status;
  } finally { clearTimeout(t); }
}

const WAIT_UNITS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

/** Runs a workflow run from its current step until it waits, ends or fails. */
export async function advance(runId: number) {
  const run = await one('SELECT * FROM workflow_runs WHERE id=$1', [runId]);
  if (!run || !['active', 'waiting'].includes(run.status)) return;
  const wf = await one('SELECT * FROM workflows WHERE id=$1', [run.workflow_id]);
  if (!wf || wf.status !== 'published') {
    await query(`UPDATE workflow_runs SET status='stopped', updated_at=now() WHERE id=$1`, [runId]);
    return;
  }
  const steps = wf.steps as Step[];
  let i = run.step_index as number;
  const L = run.location_id as number;
  const C = run.contact_id as number;
  let guard = 0;
  while (i < steps.length && guard++ < 200) {
    const s = steps[i];
    const c = s.config ?? {};
    try {
      switch (s.type) {
        case 'send_sms': case 'send_email': case 'send_whatsapp': {
          const channel = s.type.replace('send_', '');
          const m = await sendMessage({ locationId: L, contactId: C, channel, body: c.body ?? '', subject: c.subject, source: `workflow:${wf.id}` });
          await log(runId, i, s.type, `${channel} ${m.status}`, !m.status.startsWith('failed'));
          break;
        }
        case 'internal_notification': {
          const body = await mergeFor(L, C, c.body ?? 'Workflow notification');
          await notifyTeam(L, c.title ?? wf.name, body, `/contacts/${C}`, c.user_id ? Number(c.user_id) : null);
          await log(runId, i, s.type, 'Team notified');
          break;
        }
        case 'add_tag': case 'remove_tag': {
          const tag = String(c.tag ?? '').trim();
          if (tag) {
            if (s.type === 'add_tag') {
              await query(`UPDATE contacts SET tags = ARRAY(SELECT DISTINCT unnest(tags || ARRAY[$3]::text[])), updated_at=now() WHERE id=$1 AND location_id=$2`, [C, L, tag]);
              await query('INSERT INTO tags(location_id, name) VALUES ($1,$2) ON CONFLICT DO NOTHING', [L, tag]);
            } else {
              await query(`UPDATE contacts SET tags = array_remove(tags, $3), updated_at=now() WHERE id=$1 AND location_id=$2`, [C, L, tag]);
            }
          }
          await log(runId, i, s.type, `${s.type === 'add_tag' ? 'Added' : 'Removed'} tag "${tag}"`);
          // Tag changes can start other workflows (not this one again within the same run).
          if (tag) await emit(L, s.type === 'add_tag' ? 'tag_added' : 'tag_removed', C, { tag });
          break;
        }
        case 'create_task': {
          const due = new Date(Date.now() + Number(c.due_in_days ?? 1) * 86_400_000);
          await query('INSERT INTO tasks(location_id, contact_id, title, body, due_at, assigned_to) VALUES ($1,$2,$3,$4,$5,$6)',
            [L, C, await mergeFor(L, C, c.title ?? 'Follow up'), await mergeFor(L, C, c.body ?? ''), due, c.user_id ?? null]);
          await log(runId, i, s.type, 'Task created');
          break;
        }
        case 'create_opportunity': {
          const stage = c.stage_id ? await one('SELECT s.* FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=$1 AND p.location_id=$2', [c.stage_id, L])
            : await one('SELECT s.* FROM pipeline_stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.location_id=$1 ORDER BY p.id, s.position LIMIT 1', [L]);
          if (!stage) { await log(runId, i, s.type, 'No pipeline to add the opportunity to', false); break; }
          const existing = await one(`SELECT id FROM opportunities WHERE contact_id=$1 AND pipeline_id=$2 AND status='open'`, [C, stage.pipeline_id]);
          if (existing) { await query('UPDATE opportunities SET stage_id=$2, stage_changed_at=now(), updated_at=now() WHERE id=$1', [existing.id, stage.id]); }
          else {
            await query('INSERT INTO opportunities(location_id, pipeline_id, stage_id, contact_id, name, value, source) VALUES ($1,$2,$3,$4,$5,$6,$7)',
              [L, stage.pipeline_id, stage.id, C, await mergeFor(L, C, c.name ?? '{{contact.name}}'), Number(c.value ?? 0), 'workflow']);
          }
          await log(runId, i, s.type, existing ? 'Opportunity moved' : 'Opportunity created');
          break;
        }
        case 'move_opportunity': {
          const r = await query(`UPDATE opportunities SET stage_id=$3, status=COALESCE($4, status), stage_changed_at=now(), updated_at=now()
                                 WHERE contact_id=$1 AND location_id=$2 AND pipeline_id=(SELECT pipeline_id FROM pipeline_stages WHERE id=$3) RETURNING id`,
            [C, L, c.stage_id, c.status ?? null]);
          await log(runId, i, s.type, r.rowCount ? 'Opportunity moved' : 'No opportunity in that pipeline', !!r.rowCount);
          break;
        }
        case 'update_field': {
          const std = ['first_name', 'last_name', 'email', 'phone', 'source', 'company_name', 'city', 'state', 'website', 'type'];
          const val = await mergeFor(L, C, String(c.value ?? ''));
          if (std.includes(c.field)) await query(`UPDATE contacts SET ${c.field} = $3, updated_at=now() WHERE id=$1 AND location_id=$2`, [C, L, val]);
          else await query(`UPDATE contacts SET custom = custom || jsonb_build_object($3::text, $4::text), updated_at=now() WHERE id=$1 AND location_id=$2`, [C, L, String(c.field), val]);
          await log(runId, i, s.type, `Set ${c.field}`);
          break;
        }
        case 'assign_user': {
          await query('UPDATE contacts SET assigned_to=$3 WHERE id=$1 AND location_id=$2', [C, L, c.user_id ?? null]);
          await log(runId, i, s.type, 'Contact assigned');
          break;
        }
        case 'wait': {
          const ms = Number(c.amount ?? 1) * (WAIT_UNITS[c.unit ?? 'days'] ?? WAIT_UNITS.days);
          await query(`UPDATE workflow_runs SET status='waiting', step_index=$2, resume_at=now() + ($3 || ' milliseconds')::interval, updated_at=now() WHERE id=$1`, [runId, i + 1, String(ms)]);
          await log(runId, i, s.type, `Waiting ${c.amount ?? 1} ${c.unit ?? 'days'}`);
          return;
        }
        case 'if_tag': {
          const has = await one('SELECT 1 FROM contacts WHERE id=$1 AND $2 = ANY(tags)', [C, String(c.tag ?? '')]);
          await log(runId, i, s.type, has ? `Has tag "${c.tag}"` : `Does not have tag "${c.tag}"`);
          if (!has) {
            if (c.else === 'end') { i = steps.length; continue; }
            i += 1 + Number(c.skip ?? 1);
            continue;
          }
          break;
        }
        case 'goto': {
          const target = Number(c.step ?? 0);
          await log(runId, i, s.type, `Go to step ${target + 1}`);
          i = Math.max(0, Math.min(target, steps.length));
          continue;
        }
        case 'add_to_workflow': {
          if (Number(c.workflow_id) !== wf.id) await enroll(L, Number(c.workflow_id), C, { from: wf.id });
          await log(runId, i, s.type, 'Added to another workflow');
          break;
        }
        case 'remove_from_workflow': {
          await query(`UPDATE workflow_runs SET status='stopped', updated_at=now() WHERE workflow_id=$1 AND contact_id=$2 AND id <> $3 AND status IN ('active','waiting')`, [c.workflow_id, C, runId]);
          await log(runId, i, s.type, 'Removed from workflow');
          break;
        }
        case 'webhook': {
          const contact = await one('SELECT * FROM contacts WHERE id=$1', [C]);
          const status = await postJson(String(c.url ?? ''), { workflow: wf.name, contact, context: run.context });
          await log(runId, i, s.type, `Webhook answered ${status}`, status < 400);
          break;
        }
        case 'manual_call': {
          await query('INSERT INTO manual_actions(location_id, contact_id, kind, instructions, workflow_id, assigned_to) VALUES ($1,$2,$3,$4,$5,$6)',
            [L, C, c.kind ?? 'call', c.instructions ?? '', wf.id, c.user_id ?? null]);
          await log(runId, i, s.type, 'Manual action queued');
          break;
        }
        case 'send_review_request': {
          const t = token(12);
          await query('INSERT INTO review_requests(location_id, contact_id, channel, token) VALUES ($1,$2,$3,$4)', [L, C, c.channel ?? 'sms', t]);
          const link = `${publicOrigin()}/p/review/${t}`;
          await sendMessage({ locationId: L, contactId: C, channel: c.channel ?? 'sms', body: `${c.body ?? 'Hi {{contact.first_name}}, thank you for choosing {{location.name}}! Would you leave us a quick review?'} ${link}`, subject: 'How did we do?', source: `workflow:${wf.id}` });
          await log(runId, i, s.type, 'Review request sent');
          break;
        }
        case 'grant_course': {
          await query('INSERT INTO course_access(location_id, course_id, contact_id, token) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [L, c.course_id, C, token(12)]);
          await log(runId, i, s.type, 'Course access granted');
          break;
        }
        case 'set_dnd': {
          await query('UPDATE contacts SET dnd=$3 WHERE id=$1 AND location_id=$2', [C, L, c.on !== false]);
          await log(runId, i, s.type, c.on !== false ? 'Do not disturb on' : 'Do not disturb off');
          break;
        }
        default:
          await log(runId, i, String(s.type), 'Unknown step skipped', false);
      }
    } catch (e) {
      await log(runId, i, s.type, `Failed: ${(e as Error).message}`, false);
      if (c.stop_on_error) {
        await query(`UPDATE workflow_runs SET status='failed', step_index=$2, updated_at=now() WHERE id=$1`, [runId, i]);
        return;
      }
    }
    i++;
  }
  await query(`UPDATE workflow_runs SET status='finished', step_index=$2, resume_at=NULL, updated_at=now() WHERE id=$1`, [runId, i]);
}

/** Resumes runs whose wait is over. Safe to call repeatedly. */
export async function runDueWorkflows(limit = 100) {
  const due = (await query(
    `UPDATE workflow_runs SET status='active', updated_at=now()
      WHERE id IN (SELECT id FROM workflow_runs WHERE status='waiting' AND resume_at <= now() ORDER BY resume_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING id`, [limit])).rows;
  for (const r of due) await advance(r.id);
  return due.length;
}

/** Stops runs that should end when the contact replies. */
export async function stopOnReply(locationId: number, contactId: number) {
  await query(`UPDATE workflow_runs r SET status='stopped', updated_at=now() FROM workflows w
               WHERE r.workflow_id=w.id AND w.stop_on_reply AND r.location_id=$1 AND r.contact_id=$2 AND r.status IN ('active','waiting')`, [locationId, contactId]);
}

/** Starts "birthday" workflows for contacts whose birthday is today (run once a day). */
export async function runBirthdays() {
  const rows = (await query(`SELECT id, location_id FROM contacts WHERE deleted_at IS NULL AND date_of_birth IS NOT NULL
     AND to_char(date_of_birth, 'MM-DD') = to_char(now() AT TIME ZONE 'Asia/Kolkata', 'MM-DD')`)).rows;
  for (const r of rows) await emit(r.location_id, 'birthday', r.id, { year: new Date().getFullYear() });
  return rows.length;
}
