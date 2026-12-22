import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, del, put } from '../lib/api';
import { ago, dateTime, name } from '../lib/format';
import { Badge, Empty, Err, Field, Loading, Page, confirmed, toast, useAction, useLoad } from '../components/ui';
import { UserPicker } from '../components/resource';

const ACTION_LABELS: Record<string, string> = {
  send_sms: 'Send SMS', send_email: 'Send email', send_whatsapp: 'Send WhatsApp', internal_notification: 'Notify the team', add_tag: 'Add tag', remove_tag: 'Remove tag',
  create_task: 'Create task', create_opportunity: 'Create or move opportunity', move_opportunity: 'Move opportunity', update_field: 'Update contact field', assign_user: 'Assign to user',
  wait: 'Wait', if_tag: 'If contact has tag', goto: 'Go to step', add_to_workflow: 'Add to another workflow', remove_from_workflow: 'Remove from a workflow', webhook: 'Send webhook',
  manual_call: 'Manual call or message', send_review_request: 'Send review request', grant_course: 'Give course access', set_dnd: 'Set do not disturb',
};

export function Workflows() {
  const { data, reload } = useLoad<{ items: any[] }>('/workflows');
  const cat = useLoad<any>('/workflows/catalog');
  const nav = useNavigate(); const act = useAction();
  return (
    <Page title="Automation" tabs={[{ to: '/automation', label: 'Workflows' }]} actions={<button className="btn primary" onClick={() => act.run(async () => { const r = await api('/workflows', { body: { name: 'New workflow' } }); nav(`/automation/${r.id}`); })}>New workflow</button>}>
      <Err msg={act.error} />
      {cat.data && <div className="card" style={{ marginBottom: 14 }}><h2>Start from a recipe</h2><div className="grid3">
        {cat.data.recipes.map((r: any) => <div key={r.key} className="card" style={{ margin: 0 }}><strong>{r.name}</strong><p className="muted">{r.description}</p>
          <button className="btn small" onClick={() => act.run(async () => { const w = await api('/workflows', { body: { recipe: r.key } }); nav(`/automation/${w.id}`); })}>Use recipe</button></div>)}</div></div>}
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No workflows yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Name</th><th>Status</th><th>Enrolled</th><th>Running now</th><th>Updated</th><th /></tr></thead><tbody>
          {data.items.map((w) => <tr key={w.id} className="click" onClick={() => nav(`/automation/${w.id}`)}><td>{w.folder && <span className="faint">{w.folder} / </span>}{w.name}</td><td><Badge value={w.status} /></td><td>{w.enrolled}</td><td>{w.active_runs}</td><td className="faint">{ago(w.updated_at)}</td>
            <td onClick={(e) => e.stopPropagation()}><button className="btn small" onClick={async () => { await api(`/workflows/${w.id}/copy`, { body: {} }); reload(); }}>Copy</button></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

function useOptions() {
  const pipes = useLoad<{ items: any[] }>('/pipelines'); const forms = useLoad<{ items: any[] }>('/forms?kind=form'); const surveys = useLoad<{ items: any[] }>('/forms?kind=survey');
  const cals = useLoad<{ items: any[] }>('/calendars'); const links = useLoad<{ items: any[] }>('/trigger-links'); const wfs = useLoad<{ items: any[] }>('/workflows'); const courses = useLoad<{ items: any[] }>('/courses');
  const stages = (pipes.data?.items ?? []).flatMap((p) => p.stages.map((s: any) => ({ value: s.id, label: `${p.name} › ${s.name}` })));
  return {
    pipelines: (pipes.data?.items ?? []).map((p) => ({ value: p.id, label: p.name })), stages,
    forms: [...(forms.data?.items ?? []), ...(surveys.data?.items ?? [])].map((f) => ({ value: f.id, label: f.name })), calendars: (cals.data?.items ?? []).map((c) => ({ value: c.id, label: c.name })),
    links: (links.data?.items ?? []).map((l) => ({ value: l.id, label: l.name })), workflows: (wfs.data?.items ?? []).map((w) => ({ value: w.id, label: w.name })), courses: (courses.data?.items ?? []).map((c) => ({ value: c.id, label: c.title })),
  };
}
type Opts = ReturnType<typeof useOptions>;

function Sel({ value, onChange, options, empty = 'Any' }: { value: any; onChange: (v: any) => void; options: { value: any; label: string }[]; empty?: string }) {
  return <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value))}><option value="">{empty}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
}

function TriggerFilter({ t, set, o }: { t: any; set: (f: any) => void; o: Opts }) {
  const f = t.filter ?? {};
  const s = (k: string) => (v: any) => set({ ...f, [k]: v });
  switch (t.type) {
    case 'tag_added': case 'tag_removed': return <Field label="Tag"><input value={f.tag ?? ''} onChange={(e) => s('tag')(e.target.value)} /></Field>;
    case 'form_submitted': case 'survey_submitted': return <Field label="Form"><Sel value={f.form_id} onChange={s('form_id')} options={o.forms} empty="Any form" /></Field>;
    case 'appointment_booked': return <Field label="Calendar"><Sel value={f.calendar_id} onChange={s('calendar_id')} options={o.calendars} empty="Any calendar" /></Field>;
    case 'appointment_status': return <Field label="New status"><Sel value={f.status} onChange={s('status')} options={['confirmed', 'cancelled', 'showed', 'noshow'].map((x) => ({ value: x, label: x }))} /></Field>;
    case 'opportunity_created': return <Field label="Pipeline"><Sel value={f.pipeline_id} onChange={s('pipeline_id')} options={o.pipelines} /></Field>;
    case 'stage_changed': return <Field label="Moved to stage"><Sel value={f.stage_id} onChange={s('stage_id')} options={o.stages} /></Field>;
    case 'opportunity_status': return <Field label="Status"><Sel value={f.status} onChange={s('status')} options={['won', 'lost', 'abandoned', 'open'].map((x) => ({ value: x, label: x }))} /></Field>;
    case 'inbound_message': return <Field label="Channel"><Sel value={f.channel} onChange={s('channel')} options={['sms', 'email', 'whatsapp', 'live_chat', 'facebook', 'instagram'].map((x) => ({ value: x, label: x }))} /></Field>;
    case 'trigger_link_clicked': return <Field label="Link"><Sel value={f.link_id} onChange={s('link_id')} options={o.links} /></Field>;
    case 'course_enrolled': return <Field label="Course"><Sel value={f.course_id} onChange={s('course_id')} options={o.courses} /></Field>;
    default: return null;
  }
}

function StepConfig({ step, set, o, count }: { step: any; set: (c: any) => void; o: Opts; count: number }) {
  const c = step.config ?? {};
  const s = (k: string) => (v: any) => set({ ...c, [k]: v });
  const txt = (k: string, label: string, area = false, hint?: string) => <Field label={label} hint={hint}>{area ? <textarea value={c[k] ?? ''} onChange={(e) => s(k)(e.target.value)} /> : <input value={c[k] ?? ''} onChange={(e) => s(k)(e.target.value)} />}</Field>;
  const merge = 'Merge fields: {{contact.first_name}}, {{location.name}}, {{custom_values.key}}';
  switch (step.type) {
    case 'send_sms': case 'send_whatsapp': return txt('body', 'Message', true, merge);
    case 'send_email': return <>{txt('subject', 'Subject')}{txt('body', 'Message', true, merge)}</>;
    case 'internal_notification': return <>{txt('title', 'Title')}{txt('body', 'Message', true)}<Field label="Only notify"><UserPicker value={c.user_id} onChange={s('user_id')} /></Field></>;
    case 'add_tag': case 'remove_tag': return txt('tag', 'Tag');
    case 'create_task': return <>{txt('title', 'Task title')}{txt('body', 'Details', true)}<Field label="Due in days"><input type="number" value={c.due_in_days ?? 1} onChange={(e) => s('due_in_days')(Number(e.target.value))} /></Field><Field label="Assign to"><UserPicker value={c.user_id} onChange={s('user_id')} /></Field></>;
    case 'create_opportunity': return <><Field label="Stage"><Sel value={c.stage_id} onChange={s('stage_id')} options={o.stages} empty="First stage of the first pipeline" /></Field>{txt('name', 'Opportunity name')}<Field label="Value"><input type="number" value={c.value ?? 0} onChange={(e) => s('value')(Number(e.target.value))} /></Field></>;
    case 'move_opportunity': return <><Field label="Move to stage"><Sel value={c.stage_id} onChange={s('stage_id')} options={o.stages} empty="Choose" /></Field><Field label="And set status"><Sel value={c.status} onChange={s('status')} options={['open', 'won', 'lost'].map((x) => ({ value: x, label: x }))} empty="Keep" /></Field></>;
    case 'update_field': return <>{txt('field', 'Field', false, 'first_name, last_name, email, phone, source, company_name, city, state, website, type, or a custom field key')}{txt('value', 'New value')}</>;
    case 'assign_user': return <Field label="Assign to"><UserPicker value={c.user_id} onChange={s('user_id')} /></Field>;
    case 'wait': return <div className="row"><input type="number" style={{ width: 100 }} value={c.amount ?? 1} onChange={(e) => s('amount')(Number(e.target.value))} /><select style={{ width: 140 }} value={c.unit ?? 'days'} onChange={(e) => s('unit')(e.target.value)}><option>minutes</option><option>hours</option><option>days</option></select></div>;
    case 'if_tag': return <>{txt('tag', 'Tag')}<Field label="If not"><select value={c.else ?? 'skip'} onChange={(e) => s('else')(e.target.value)}><option value="skip">Skip the next steps</option><option value="end">End the workflow</option></select></Field>
      {c.else !== 'end' && <Field label="How many steps to skip"><input type="number" value={c.skip ?? 1} onChange={(e) => s('skip')(Number(e.target.value))} /></Field>}</>;
    case 'goto': return <Field label="Step number"><input type="number" min={1} max={count} value={(c.step ?? 0) + 1} onChange={(e) => s('step')(Number(e.target.value) - 1)} /></Field>;
    case 'add_to_workflow': case 'remove_from_workflow': return <Field label="Workflow"><Sel value={c.workflow_id} onChange={s('workflow_id')} options={o.workflows} empty="Choose" /></Field>;
    case 'webhook': return txt('url', 'URL', false, 'TeamSight posts the contact as JSON.');
    case 'manual_call': return <><Field label="Type"><select value={c.kind ?? 'call'} onChange={(e) => s('kind')(e.target.value)}><option>call</option><option>sms</option><option>email</option></select></Field>{txt('instructions', 'Instructions', true)}<Field label="For"><UserPicker value={c.user_id} onChange={s('user_id')} /></Field></>;
    case 'send_review_request': return <><Field label="Channel"><select value={c.channel ?? 'sms'} onChange={(e) => s('channel')(e.target.value)}><option>sms</option><option>email</option><option>whatsapp</option></select></Field>{txt('body', 'Message (the review link is added at the end)', true)}</>;
    case 'grant_course': return <Field label="Course"><Sel value={c.course_id} onChange={s('course_id')} options={o.courses} empty="Choose" /></Field>;
    case 'set_dnd': return <label className="row"><input type="checkbox" checked={c.on !== false} onChange={(e) => s('on')(e.target.checked)} /> Turn do not disturb on</label>;
    default: return null;
  }
}

export function WorkflowBuilder() {
  const { id } = useParams();
  const { data, reload } = useLoad<any>(`/workflows/${id}`, [id]);
  const cat = useLoad<any>('/workflows/catalog');
  const runs = useLoad<{ items: any[] }>(`/workflows/${id}/runs`, [id]);
  const o = useOptions();
  const [w, setW] = useState<any>(null); const [tab, setTab] = useState<'build' | 'history'>('build');
  const act = useAction(); const nav = useNavigate();
  useEffect(() => { if (data) setW(data); }, [data]);
  if (!w || !cat.data) return <Loading />;
  const save = () => put(`/workflows/${id}`, { name: w.name, folder: w.folder, triggers: w.triggers, steps: w.steps, allow_reentry: w.allow_reentry, stop_on_reply: w.stop_on_reply });
  const setStep = (i: number, v: any) => setW({ ...w, steps: w.steps.map((s: any, j: number) => (j === i ? v : s)) });
  const move = (i: number, d: number) => { const st = [...w.steps]; const [x] = st.splice(i, 1); st.splice(i + d, 0, x); setW({ ...w, steps: st }); };
  return (
    <Page title={w.name} actions={<>
      <Badge value={w.status} />
      <button className="btn" onClick={() => act.run(save, 'Saved')}>Save</button>
      <button className="btn primary" onClick={() => act.run(async () => { await save(); await api(`/workflows/${id}/status`, { body: { status: w.status === 'published' ? 'draft' : 'published' } }); reload(); }, w.status === 'published' ? 'Turned off' : 'Published')}>{w.status === 'published' ? 'Turn off' : 'Publish'}</button>
      <button className="btn danger" onClick={() => confirmed('Delete this workflow?') && act.run(async () => { await del(`/workflows/${id}`); nav('/automation'); })}>Delete</button></>}>
      <div className="tabs"><a href="#build" className={tab === 'build' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setTab('build'); }}>Builder</a><a href="#history" className={tab === 'history' ? 'active' : ''} onClick={(e) => { e.preventDefault(); setTab('history'); runs.reload(); }}>Enrollment history</a></div>
      <Err msg={act.error} />
      {tab === 'build' ? (
        <div className="builder">
          <div className="card">
            <Field label="Name"><input value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} /></Field>
            <Field label="Folder"><input value={w.folder} onChange={(e) => setW({ ...w, folder: e.target.value })} /></Field>
            <label className="row"><input type="checkbox" checked={w.allow_reentry} onChange={(e) => setW({ ...w, allow_reentry: e.target.checked })} /> Let a contact go through more than once</label>
            <label className="row" style={{ marginTop: 6 }}><input type="checkbox" checked={w.stop_on_reply} onChange={(e) => setW({ ...w, stop_on_reply: e.target.checked })} /> Stop when the contact replies</label>
            <p className="faint" style={{ marginTop: 12 }}>Changes apply once you save. Published workflows start for every matching event.</p>
          </div>
          <div>
            <div className="step"><h3>When this happens</h3>
              {w.triggers.map((t: any, i: number) => <div key={i} className="card" style={{ padding: 10, marginBottom: 8 }}>
                <div className="row"><select className="grow" value={t.type} onChange={(e) => setW({ ...w, triggers: w.triggers.map((x: any, j: number) => (j === i ? { type: e.target.value, filter: {} } : x)) })}>{cat.data.triggers.map((x: any) => <option key={x.type} value={x.type}>{x.label}</option>)}</select>
                  <button className="btn small ghost" onClick={() => setW({ ...w, triggers: w.triggers.filter((_: any, j: number) => j !== i) })}>✕</button></div>
                <TriggerFilter t={t} o={o} set={(f) => setW({ ...w, triggers: w.triggers.map((x: any, j: number) => (j === i ? { ...x, filter: f } : x)) })} />
              </div>)}
              <button className="btn small" onClick={() => setW({ ...w, triggers: [...w.triggers, { type: 'contact_created', filter: {} }] })}>+ Trigger</button>
            </div>
            {w.steps.map((s: any, i: number) => <div key={i}><div className="connector" />
              <div className="step">
                <div className="row" style={{ marginBottom: 6 }}><strong className="grow">{i + 1}. {ACTION_LABELS[s.type] ?? s.type}</strong>
                  <button className="btn small ghost" disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button className="btn small ghost" disabled={i === w.steps.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button className="btn small ghost" onClick={() => setW({ ...w, steps: w.steps.filter((_: any, j: number) => j !== i) })}>✕</button></div>
                <StepConfig step={s} o={o} count={w.steps.length} set={(c) => setStep(i, { ...s, config: c })} />
              </div></div>)}
            <div className="connector" />
            <div className="step"><select value="" onChange={(e) => e.target.value && setW({ ...w, steps: [...w.steps, { type: e.target.value, config: {} }] })}>
              <option value="">+ Add a step…</option>{cat.data.actions.map((a: string) => <option key={a} value={a}>{ACTION_LABELS[a] ?? a}</option>)}</select></div>
          </div>
        </div>
      ) : (
        !runs.data ? <Loading /> : runs.data.items.length === 0 ? <Empty>Nobody has gone through this workflow yet.</Empty> : runs.data.items.map((r) => (
          <div key={r.id} className="card"><div className="row"><strong className="grow">{name(r)}</strong><Badge value={r.status} /><span className="faint">{dateTime(r.created_at)}</span>
            {['active', 'waiting'].includes(r.status) && <button className="btn small" onClick={async () => { await api(`/workflows/runs/${r.id}/stop`, { body: {} }); runs.reload(); toast('Stopped'); }}>Stop</button>}</div>
            {r.logs.map((l: any) => <div key={l.id} className="faint">{l.ok ? '✓' : '✕'} Step {l.step_index + 1} · {l.message} · {ago(l.created_at)}</div>)}</div>))
      )}
    </Page>
  );
}
