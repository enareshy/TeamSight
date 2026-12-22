import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, patch } from '../lib/api';
import { useSession } from '../lib/session';
import { date, dateTime, money, name } from '../lib/format';
import { Badge, Copy, Empty, Err, Field, Loading, Modal, Page, confirmed, toast, useAction, useLoad } from '../components/ui';
import { ContactPicker, Resource } from '../components/resource';

export const PAY_TABS = [
  { to: '/payments', label: 'Invoices' }, { to: '/payments/estimates', label: 'Estimates' }, { to: '/payments/subscriptions', label: 'Recurring' },
  { to: '/payments/documents', label: 'Documents & contracts' }, { to: '/payments/transactions', label: 'Transactions' }, { to: '/payments/products', label: 'Products & payment links' },
  { to: '/payments/coupons', label: 'Coupons' }, { to: '/payments/settings', label: 'Payment settings' },
];

function InvoiceList({ kind }: { kind: 'invoice' | 'estimate' }) {
  const [status, setStatus] = useState('');
  const { data } = useLoad<any>(`/invoices?kind=${kind}${status ? `&status=${status}` : ''}`, [kind, status]);
  const nav = useNavigate();
  const statuses = kind === 'invoice' ? ['draft', 'sent', 'viewed', 'partially_paid', 'paid', 'void'] : ['draft', 'sent', 'viewed', 'accepted', 'declined', 'invoiced'];
  return (
    <Page title="Payments" tabs={PAY_TABS} actions={<Link className="btn primary" to={`/payments/new?kind=${kind}`}>New {kind}</Link>}>
      {kind === 'invoice' && data && <div className="grid3" style={{ marginBottom: 14 }}>
        <div className="card"><div className="faint">Billed</div><div className="stat">{money(data.summary.billed)}</div></div>
        <div className="card"><div className="faint">Collected</div><div className="stat">{money(data.summary.paid)}</div></div>
        <div className="card"><div className="faint">Overdue</div><div className="stat">{money(data.summary.overdue)}</div></div></div>}
      <div className="row" style={{ marginBottom: 10 }}><select style={{ width: 180 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{statuses.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></div>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No {kind}s yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Number</th><th>Customer</th><th>Issued</th><th>Due</th><th>Total</th><th>Paid</th><th>Status</th></tr></thead><tbody>
          {data.items.map((i: any) => <tr key={i.id} className="click" onClick={() => nav(`/payments/${i.id}`)}><td>{i.number}{i.recurring && <span className="badge accent" style={{ marginLeft: 6 }}>{i.recurring}</span>}</td><td>{i.contact_id ? name(i) : '—'}</td>
            <td>{date(i.issue_date)}</td><td>{date(i.due_date)}</td><td>{money(i.total)}</td><td>{money(i.amount_paid)}</td><td><Badge value={i.status} /></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}
export const Invoices = () => <InvoiceList kind="invoice" />;
export const Estimates = () => <InvoiceList kind="estimate" />;

interface Line { name: string; description: string; qty: number; price: number; tax_percent: number; product_id?: number | null }

export function InvoiceEditor() {
  const { id } = useParams(); const [sp] = useSearchParams(); const nav = useNavigate();
  const isNew = !id || id === 'new';
  const existing = useLoad<any>(isNew ? null : `/invoices/${id}`, [id]);
  const products = useLoad<{ items: any[] }>('/products');
  const [f, setF] = useState<any>({ kind: sp.get('kind') ?? 'invoice', contact_id: sp.get('contact') ? Number(sp.get('contact')) : null, title: '', due_date: '', notes: '', discount_percent: 0, coupon_code: '', recurring: '', items: [{ name: '', description: '', qty: 1, price: 0, tax_percent: 18 }] as Line[] });
  const [pay, setPay] = useState(false);
  const act = useAction();
  useEffect(() => { if (existing.data) setF({ ...existing.data, due_date: existing.data.due_date ?? '', recurring: existing.data.recurring ?? '' }); }, [existing.data]);
  if (!isNew && !existing.data) return <Loading />;
  const inv = existing.data;
  const editable = isNew || (['draft', 'sent', 'viewed'].includes(inv.status) && inv.amount_paid === 0);
  const sub = f.items.reduce((s: number, i: Line) => s + i.qty * i.price, 0);
  const disc = Number(f.discount_percent) / 100;
  const tax = f.items.reduce((s: number, i: Line) => s + i.qty * i.price * (1 - disc) * (i.tax_percent / 100), 0);
  const setLine = (n: number, k: keyof Line, v: any) => setF({ ...f, items: f.items.map((l: Line, j: number) => (j === n ? { ...l, [k]: v } : l)) });
  const save = () => act.run(async () => {
    const body = { kind: f.kind, contact_id: f.contact_id, title: f.title, due_date: f.due_date || null, notes: f.notes, discount_percent: Number(f.discount_percent) || 0, recurring: f.recurring || null,
      coupon_code: isNew ? f.coupon_code || null : undefined, items: f.items.filter((l: Line) => l.name).map((l: Line) => ({ ...l, qty: Number(l.qty), price: Number(l.price), tax_percent: Number(l.tax_percent) })) };
    if (isNew) { const r = await api('/invoices', { body }); nav(`/payments/${r.id}`, { replace: true }); } else { await patch(`/invoices/${id}`, body); existing.reload(); }
  }, 'Saved');
  const title = isNew ? `New ${f.kind}` : `${inv.kind === 'invoice' ? 'Invoice' : 'Estimate'} ${inv.number}`;
  return (
    <Page title={title} tabs={PAY_TABS} actions={!isNew && <>
      <Badge value={inv.status} />
      <a className="btn" href={inv.link} target="_blank" rel="noreferrer">Customer view</a><Copy text={inv.link} label="Copy link" />
      {inv.status !== 'void' && inv.status !== 'paid' && <button className="btn" onClick={() => act.run(async () => { await api(`/invoices/${id}/send`, { body: { channel: 'email' } }); existing.reload(); }, 'Sent by email')}>Send by email</button>}
      {inv.status !== 'void' && inv.status !== 'paid' && <button className="btn" onClick={() => act.run(async () => { await api(`/invoices/${id}/send`, { body: { channel: 'whatsapp' } }); existing.reload(); }, 'Sent on WhatsApp')}>Send on WhatsApp</button>}
      {inv.kind === 'invoice' && !['paid', 'void', 'draft'].includes(inv.status) && <button className="btn primary" onClick={() => setPay(true)}>Record payment</button>}
      {inv.kind === 'estimate' && inv.status !== 'invoiced' && <button className="btn primary" onClick={() => act.run(async () => { const r = await api(`/invoices/${id}/convert`, { body: {} }); nav(`/payments/${r.id}`); })}>Make invoice</button>}
      {inv.kind === 'invoice' && inv.amount_paid === 0 && inv.status !== 'void' && <button className="btn danger" onClick={() => confirmed('Void this invoice?') && act.run(async () => { await api(`/invoices/${id}/void`, { body: {} }); existing.reload(); })}>Void</button>}
    </>}>
      <Err msg={act.error} />
      <div className="card">
        <div className="grid2">
          <Field label="Customer">{editable ? <ContactPicker value={f.contact_id} onChange={(v) => setF({ ...f, contact_id: v })} /> : <Link to={`/contacts/${inv.contact_id}`}>{name(inv)}</Link>}</Field>
          <Field label="Title"><input disabled={!editable} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Due date"><input disabled={!editable} type="date" value={f.due_date ?? ''} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
          {f.kind === 'invoice' && <Field label="Repeat" hint="A new invoice is created and emailed on each date."><select disabled={!editable} value={f.recurring ?? ''} onChange={(e) => setF({ ...f, recurring: e.target.value })}><option value="">Does not repeat</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></Field>}
        </div>
        <table className="t"><thead><tr><th>Item</th><th style={{ width: 80 }}>Qty</th><th style={{ width: 130 }}>Price</th><th style={{ width: 90 }}>Tax %</th><th style={{ width: 120 }}>Amount</th><th /></tr></thead><tbody>
          {f.items.map((l: Line, n: number) => <tr key={n}>
            <td><input disabled={!editable} list="products" value={l.name} placeholder="Item or service" onChange={(e) => { const p = products.data?.items.find((x) => x.name === e.target.value); if (p) setF({ ...f, items: f.items.map((x: Line, j: number) => (j === n ? { name: p.name, description: p.description, qty: 1, price: p.price, tax_percent: p.tax_percent, product_id: p.id } : x)) }); else setLine(n, 'name', e.target.value); }} />
              <input disabled={!editable} style={{ marginTop: 4 }} placeholder="Description" value={l.description} onChange={(e) => setLine(n, 'description', e.target.value)} /></td>
            <td><input disabled={!editable} type="number" value={l.qty} onChange={(e) => setLine(n, 'qty', Number(e.target.value))} /></td>
            <td><input disabled={!editable} type="number" value={l.price} onChange={(e) => setLine(n, 'price', Number(e.target.value))} /></td>
            <td><input disabled={!editable} type="number" value={l.tax_percent} onChange={(e) => setLine(n, 'tax_percent', Number(e.target.value))} /></td>
            <td>{money(l.qty * l.price)}</td>
            <td>{editable && f.items.length > 1 && <button className="btn small ghost" onClick={() => setF({ ...f, items: f.items.filter((_: Line, j: number) => j !== n) })}>✕</button>}</td></tr>)}
        </tbody></table>
        <datalist id="products">{products.data?.items.map((p) => <option key={p.id} value={p.name} />)}</datalist>
        {editable && <button className="btn small" onClick={() => setF({ ...f, items: [...f.items, { name: '', description: '', qty: 1, price: 0, tax_percent: 18 }] })}>+ Line</button>}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 24, marginTop: 12 }}>
          <Field label="Discount %"><input disabled={!editable} type="number" style={{ width: 100 }} value={f.discount_percent} onChange={(e) => setF({ ...f, discount_percent: e.target.value })} /></Field>
          {isNew && <Field label="Coupon"><input style={{ width: 120 }} value={f.coupon_code} onChange={(e) => setF({ ...f, coupon_code: e.target.value })} /></Field>}
          <div style={{ textAlign: 'right' }}><div className="faint">Subtotal {money(sub)}</div><div className="faint">Tax {money(tax)}</div><div className="stat">{money(sub * (1 - disc) + tax)}</div>
            {!isNew && inv.amount_paid > 0 && <div className="faint">Paid {money(inv.amount_paid)} · Balance {money(inv.total - inv.amount_paid)}</div>}</div>
        </div>
        <Field label="Notes for the customer"><textarea disabled={!editable} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {editable && <button className="btn primary" disabled={act.busy} onClick={save}>{isNew ? `Create ${f.kind}` : 'Save changes'}</button>}
      </div>
      {!isNew && inv.payments?.length > 0 && <div className="card"><h2>Payments</h2>{inv.payments.map((p: any) => <p key={p.id}>{dateTime(p.created_at)} · {money(p.amount)} · {p.method}{p.reference ? ` · ${p.reference}` : ''} <Badge value={p.status} /></p>)}</div>}
      {pay && <PayModal inv={inv} onClose={() => setPay(false)} onDone={() => { setPay(false); existing.reload(); }} />}
    </Page>
  );
}

function PayModal({ inv, onClose, onDone }: { inv: any; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(Math.round((inv.total - inv.amount_paid) * 100) / 100)); const [method, setMethod] = useState('upi'); const [ref, setRef] = useState('');
  const act = useAction();
  return (
    <Modal title={`Record payment on ${inv.number}`} onClose={onClose}>
      <Err msg={act.error} />
      <Field label="Amount"><input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Method"><select value={method} onChange={(e) => setMethod(e.target.value)}>{['upi', 'bank_transfer', 'cash', 'card', 'cheque', 'other'].map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}</select></Field>
      <Field label="Reference (UTR, cheque no.)"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      <button className="btn primary" disabled={act.busy} onClick={() => act.run(async () => { await api(`/invoices/${inv.id}/payments`, { body: { amount: Number(amount), method, reference: ref || null } }); onDone(); }, 'Payment recorded')}>Save payment</button>
    </Modal>
  );
}

export function Subscriptions() {
  const { data } = useLoad<{ items: any[] }>('/subscriptions');
  const nav = useNavigate();
  return (
    <Page title="Payments" tabs={PAY_TABS}>
      <p className="muted">Invoices that repeat. Each one creates and emails the next invoice on its date.</p>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No recurring invoices. Set "Repeat" on an invoice to start one.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>Invoice</th><th>Customer</th><th>Repeats</th><th>Next</th><th>Amount</th><th>Status</th></tr></thead><tbody>
          {data.items.map((i) => <tr key={i.id} className="click" onClick={() => nav(`/payments/${i.id}`)}><td>{i.number} {i.title}</td><td>{name(i)}</td><td>{i.recurring}</td><td>{date(i.next_run) || 'after first send'}</td><td>{money(i.total)}</td><td><Badge value={i.status} /></td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function Transactions() {
  const { data, reload } = useLoad<{ items: any[] }>('/transactions');
  return (
    <Page title="Payments" tabs={PAY_TABS}>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No payments yet.</Empty> : (
        <div className="table-wrap"><table className="t"><thead><tr><th>When</th><th>Customer</th><th>Invoice</th><th>Amount</th><th>Method</th><th>Status</th><th /></tr></thead><tbody>
          {data.items.map((t) => <tr key={t.id}><td>{dateTime(t.created_at)}</td><td>{name(t)}</td><td>{t.invoice_id && <Link to={`/payments/${t.invoice_id}`}>{t.number}</Link>}</td><td>{money(t.amount)}</td><td>{t.method}</td><td><Badge value={t.status} /></td>
            <td>{t.status === 'succeeded' && <button className="btn small ghost" onClick={async () => { if (confirmed('Mark this payment refunded? This does not move money; refund it in your bank or gateway too.')) { await api(`/transactions/${t.id}/refund`, { body: {} }); reload(); } }}>Mark refunded</button>}</td></tr>)}
        </tbody></table></div>)}
    </Page>
  );
}

export function Products() {
  const base = useLoad<{ base: string }>('/products-links');
  return (
    <Page title="Payments" tabs={PAY_TABS}>
      <p className="muted">Products fill invoice lines. Each product also has a payment link: the buyer leaves their details and gets an invoice to pay.</p>
      <Resource endpoint="/products" noun="product" search columns={[{ key: 'name', label: 'Name' }, { key: 'price', label: 'Price', render: (r) => money(r.price) }, { key: 'billing', label: 'Billing', render: (r) => r.billing.replace('_', ' ') }, { key: 'tax_percent', label: 'Tax %' },
        { key: 'active', label: 'Link', render: (r) => (r.active ? <Copy text={`${base.data?.base}${r.id}`} label="Copy payment link" /> : <Badge value="off" />) }]}
        fields={[{ key: 'name', label: 'Name', required: true }, { key: 'description', label: 'Description', type: 'textarea' }, { key: 'price', label: 'Price', type: 'number', required: true }, { key: 'tax_percent', label: 'Tax % (GST)', type: 'number' },
          { key: 'billing', label: 'Billing', type: 'select', options: [{ value: 'one_time', label: 'One time' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }], required: true }, { key: 'image_url', label: 'Image URL' }, { key: 'active', label: 'Available', type: 'checkbox' }]}
        defaults={{ billing: 'one_time', tax_percent: 18, active: true, price: 0 }} />
    </Page>
  );
}

export function Coupons() {
  return (
    <Page title="Payments" tabs={PAY_TABS}>
      <Resource endpoint="/coupons" noun="coupon" columns={[{ key: 'code', label: 'Code' }, { key: 'percent_off', label: '% off' }, { key: 'uses', label: 'Used', render: (r) => `${r.uses}${r.max_uses ? ` / ${r.max_uses}` : ''}` }, { key: 'expires_on', label: 'Expires', render: (r) => date(r.expires_on) }, { key: 'active', label: 'Active', render: (r) => <Badge value={r.active ? 'active' : 'off'} /> }]}
        fields={[{ key: 'code', label: 'Code', required: true }, { key: 'percent_off', label: '% off', type: 'number', required: true }, { key: 'max_uses', label: 'Maximum uses', type: 'number' }, { key: 'expires_on', label: 'Expires on', type: 'date' }, { key: 'active', label: 'Active', type: 'checkbox' }]}
        defaults={{ active: true }} />
    </Page>
  );
}

export function Documents() {
  const act = useAction();
  return (
    <Page title="Payments" tabs={PAY_TABS}>
      <p className="muted">Proposals, agreements and contracts your customer reads and signs online. They type their name to sign; the time and IP address are kept.</p>
      <Err msg={act.error} />
      <Resource endpoint="/documents" noun="document" columns={[{ key: 'title', label: 'Title' }, { key: 'status', label: 'Status', render: (r) => (r.is_template ? <Badge value="template" /> : <Badge value={r.status} />) }, { key: 'signer_name', label: 'Signed by' }, { key: 'created_at', label: 'Created', render: (r) => date(r.created_at) }]}
        fields={[{ key: 'title', label: 'Title', required: true }, { key: 'contact_id', label: 'Who signs', type: 'contact' }, { key: 'body', label: 'Text', type: 'textarea' }, { key: 'is_template', label: 'Keep as a template', type: 'checkbox' }]}
        rowActions={(r, reload) => !r.is_template && r.status !== 'signed' && r.contact_id ? <button className="btn small" onClick={() => act.run(async () => { await api(`/documents/${r.id}/send`, { body: {} }); reload(); }, 'Sent for signature')}>Send to sign</button> : null} />
    </Page>
  );
}

export function PaymentSettings() {
  const { me, refresh } = useSession();
  const [text, setText] = useState('');
  useEffect(() => { if (me) setText(me.location.settings?.payment_instructions ?? ''); }, [me]);
  const act = useAction();
  return (
    <Page title="Payments" tabs={PAY_TABS}>
      <div className="card"><h2>How customers pay you</h2>
        <p className="muted">Shown on every invoice until it is paid. Add your UPI ID, bank details or a payment page link.</p>
        <Err msg={act.error} />
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={'UPI: yourname@bank\nBank: Account name, number, IFSC'} />
        <button className="btn primary" style={{ marginTop: 8 }} onClick={() => act.run(async () => { await patch('/settings/options', { payment_instructions: text }); refresh(); }, 'Saved')}>Save</button></div>
      <div className="card"><h2>Payment gateways</h2><p className="muted">Card and UPI collection through Razorpay or Stripe is set up under <Link to="/settings/integrations">Settings › Integrations</Link>. Until a gateway is connected, record payments by hand on each invoice.</p></div>
    </Page>
  );
}

export const _toast = toast;
