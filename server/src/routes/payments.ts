import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { one, query, withTransaction } from '../db.js';
import { audit, gate } from '../auth.js';
import { h, idParam, loc, uid, found } from '../http.js';
import { HttpError, money, publicOrigin, token } from '../util.js';
import { sendMessage } from '../messaging.js';
import { emit } from '../automation.js';
import { logActivity } from '../contacts-lib.js';
import { crud, optStr, str } from '../crud.js';

export const itemSchema = z.object({ name: str(200).min(1), description: str(1000).default(''), qty: z.number().positive().default(1), price: z.number().min(0), tax_percent: z.number().min(0).max(100).default(0), product_id: z.number().int().nullish() });
type Item = z.infer<typeof itemSchema>;

export function totals(items: Item[], discountPercent = 0) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const subtotal = r2(items.reduce((s, i) => s + i.qty * i.price, 0));
  const disc = discountPercent / 100;
  const tax = r2(items.reduce((s, i) => s + i.qty * i.price * (1 - disc) * (i.tax_percent / 100), 0));
  const total = r2(subtotal * (1 - disc) + tax);
  return { subtotal, tax_total: tax, total };
}

export async function nextNumber(db: PoolClient | null, locationId: number, kind: 'invoice' | 'estimate') {
  const q = db ? db.query.bind(db) : query;
  const prefix = kind === 'invoice' ? 'INV' : 'EST';
  const row = (await q(`SELECT number FROM invoices WHERE location_id=$1 AND kind=$2 ORDER BY id DESC LIMIT 1`, [locationId, kind])).rows[0];
  const n = row ? Number(String(row.number).replace(/\D/g, '')) + 1 : 1;
  return `${prefix}-${String(n).padStart(4, '0')}`;
}

/** Records a payment, updates the invoice status and starts "invoice paid" workflows. */
export async function recordPayment(locationId: number, invoiceId: number, amount: number, method: string, reference?: string | null) {
  const inv = await one('SELECT * FROM invoices WHERE id=$1 AND location_id=$2', [invoiceId, locationId]);
  if (!inv) throw new HttpError(404, 'Invoice not found.');
  if (inv.kind !== 'invoice') throw new HttpError(400, 'Payments go on invoices, not estimates.');
  if (['void', 'paid'].includes(inv.status)) throw new HttpError(409, `This invoice is already ${inv.status}.`);
  const due = Math.round((inv.total - inv.amount_paid) * 100) / 100;
  if (amount <= 0 || amount > due + 0.001) throw new HttpError(400, `Enter an amount up to ${money(due)}.`);
  await query('INSERT INTO transactions(location_id, invoice_id, contact_id, amount, method, reference) VALUES ($1,$2,$3,$4,$5,$6)', [locationId, inv.id, inv.contact_id, amount, method, reference ?? null]);
  const paid = Math.round((inv.amount_paid + amount) * 100) / 100;
  const status = paid + 0.001 >= inv.total ? 'paid' : 'partially_paid';
  const row = (await query('UPDATE invoices SET amount_paid=$2, status=$3 WHERE id=$1 RETURNING *', [inv.id, paid, status])).rows[0];
  if (inv.contact_id) {
    await logActivity(locationId, inv.contact_id, 'payment', `Payment of ${money(amount)} on ${inv.number}`, { invoiceId: inv.id });
    if (status === 'paid') {
      await query(`UPDATE contacts SET type='customer' WHERE id=$1`, [inv.contact_id]);
      await emit(locationId, 'invoice_paid', inv.contact_id, { invoice_id: inv.id, total: inv.total });
      // Affiliate commission for referred customers.
      const ref = await one(`SELECT r.id, a.commission_percent FROM affiliate_referrals r JOIN affiliates a ON a.id=r.affiliate_id WHERE r.contact_id=$1 AND r.location_id=$2 ORDER BY r.id DESC LIMIT 1`, [inv.contact_id, locationId]);
      if (ref) await query('UPDATE affiliate_referrals SET sale_amount = sale_amount + $2, commission = commission + $3 WHERE id=$1', [ref.id, inv.total, Math.round(inv.total * ref.commission_percent) / 100]);
    }
  }
  return row;
}

const invoiceBody = z.object({
  kind: z.enum(['invoice', 'estimate']).default('invoice'), contact_id: z.number().int().nullish(), title: str(200).default(''),
  issue_date: z.string().optional(), due_date: z.string().nullish(), items: z.array(itemSchema).min(1, 'Add at least one line.'),
  discount_percent: z.number().min(0).max(100).default(0), coupon_code: optStr(40), notes: str(4000).default(''), recurring: z.enum(['weekly', 'monthly', 'yearly']).nullish(),
});

export function paymentsRouter() {
  const r = Router();
  r.use(['/invoices', '/products', '/coupons', '/transactions', '/documents', '/subscriptions'], gate('payments'));

  r.get('/invoices', h(async (req, res) => {
    const params: unknown[] = [loc(req), req.query.kind === 'estimate' ? 'estimate' : 'invoice'];
    const where = ['i.location_id=$1', 'i.kind=$2'];
    if (req.query.status) { params.push(String(req.query.status)); where.push(`i.status=$${params.length}`); }
    if (req.query.recurring === '1') where.push('i.recurring IS NOT NULL');
    const rows = (await query(`SELECT i.*, c.first_name, c.last_name, c.email FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE ${where.join(' AND ')} ORDER BY i.id DESC LIMIT 500`, params)).rows;
    const sum = await one(`SELECT COALESCE(sum(total) FILTER (WHERE status NOT IN ('void','draft')),0)::float AS billed, COALESCE(sum(amount_paid),0)::float AS paid,
      COALESCE(sum(total-amount_paid) FILTER (WHERE status IN ('sent','viewed','partially_paid') AND due_date < CURRENT_DATE),0)::float AS overdue
      FROM invoices WHERE location_id=$1 AND kind='invoice'`, [loc(req)]);
    res.json({ items: rows, summary: sum, linkBase: `${publicOrigin()}/p/invoice/` });
  }));

  r.get('/invoices/:id', h(async (req, res) => {
    const inv = found(await one('SELECT i.*, c.first_name, c.last_name, c.email, c.phone FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.id=$1 AND i.location_id=$2', [idParam(req), loc(req)]), 'Invoice');
    const payments = (await query('SELECT * FROM transactions WHERE invoice_id=$1 ORDER BY id', [inv.id])).rows;
    res.json({ ...inv, payments, link: `${publicOrigin()}/p/invoice/${inv.token}` });
  }));

  async function applyCoupon(L: number, code: string | null | undefined, discount: number) {
    if (!code) return discount;
    const c = await one(`SELECT * FROM coupons WHERE location_id=$1 AND upper(code)=upper($2) AND active AND (expires_on IS NULL OR expires_on >= CURRENT_DATE) AND (max_uses IS NULL OR uses < max_uses)`, [L, code]);
    if (!c) throw new HttpError(400, 'That coupon code is not valid.');
    await query('UPDATE coupons SET uses = uses + 1 WHERE id=$1', [c.id]);
    return Math.max(discount, c.percent_off);
  }

  r.post('/invoices', h(async (req, res) => {
    const b = invoiceBody.parse(req.body);
    if (b.contact_id) found(await one('SELECT id FROM contacts WHERE id=$1 AND location_id=$2', [b.contact_id, loc(req)]), 'Contact');
    const discount = await applyCoupon(loc(req), b.coupon_code, b.discount_percent);
    const t = totals(b.items, discount);
    const inv = await withTransaction(async (db) => {
      const number = await nextNumber(db, loc(req), b.kind);
      return (await db.query(`INSERT INTO invoices(location_id, kind, number, contact_id, title, issue_date, due_date, items, discount_percent, coupon_code, subtotal, tax_total, total, notes, token, recurring, next_run)
        VALUES ($1,$2,$3,$4,$5,COALESCE($6::date, CURRENT_DATE),$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
        [loc(req), b.kind, number, b.contact_id ?? null, b.title, b.issue_date ?? null, b.due_date || null, JSON.stringify(b.items), discount, b.coupon_code ?? null, t.subtotal, t.tax_total, t.total, b.notes, token(), b.recurring ?? null, null])).rows[0];
    });
    await audit(req, 'created', b.kind, inv.id);
    res.status(201).json(inv);
  }));

  r.patch('/invoices/:id', h(async (req, res) => {
    const inv = found(await one('SELECT * FROM invoices WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Invoice');
    if (!['draft', 'sent', 'viewed'].includes(inv.status) || inv.amount_paid > 0) throw new HttpError(409, 'Paid, void or accepted documents cannot be edited.');
    const b = invoiceBody.partial().parse(req.body);
    const items = b.items ?? inv.items;
    const discount = b.discount_percent ?? inv.discount_percent;
    const t = totals(items, discount);
    const row = (await query(`UPDATE invoices SET contact_id=COALESCE($3,contact_id), title=COALESCE($4,title), issue_date=COALESCE($5::date,issue_date), due_date=CASE WHEN $6::boolean THEN $7::date ELSE due_date END,
        items=$8, discount_percent=$9, subtotal=$10, tax_total=$11, total=$12, notes=COALESCE($13,notes), recurring=CASE WHEN $14::boolean THEN $15 ELSE recurring END WHERE id=$1 AND location_id=$2 RETURNING *`,
      [inv.id, loc(req), b.contact_id ?? null, b.title ?? null, b.issue_date ?? null, b.due_date !== undefined, b.due_date || null, JSON.stringify(items), discount, t.subtotal, t.tax_total, t.total, b.notes ?? null, b.recurring !== undefined, b.recurring ?? null])).rows[0];
    res.json(row);
  }));

  r.post('/invoices/:id/send', h(async (req, res) => {
    const inv = found(await one('SELECT * FROM invoices WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Invoice');
    if (!inv.contact_id) throw new HttpError(400, 'Pick a customer before sending.');
    if (inv.status === 'void') throw new HttpError(409, 'This invoice is void.');
    const b = z.object({ channel: z.enum(['email', 'sms', 'whatsapp']).default('email') }).parse(req.body ?? {});
    const link = `${publicOrigin()}/p/invoice/${inv.token}`;
    const what = inv.kind === 'invoice' ? 'invoice' : 'estimate';
    await sendMessage({ locationId: loc(req), contactId: inv.contact_id, channel: b.channel, subject: `${inv.kind === 'invoice' ? 'Invoice' : 'Estimate'} ${inv.number} from {{location.name}}`,
      body: `Hi {{contact.first_name}},\n\nHere is your ${what} ${inv.number} for ${money(inv.total)}: ${link}\n\nThank you,\n{{location.name}}`, userId: uid(req), source: 'payments' });
    const row = (await query(`UPDATE invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END, sent_at=now(),
        next_run=CASE WHEN recurring IS NOT NULL AND next_run IS NULL THEN issue_date + CASE recurring WHEN 'weekly' THEN interval '7 days' WHEN 'monthly' THEN interval '1 month' ELSE interval '1 year' END ELSE next_run END
      WHERE id=$1 RETURNING *`, [inv.id])).rows[0];
    res.json({ ...row, link });
  }));

  r.post('/invoices/:id/payments', h(async (req, res) => {
    const b = z.object({ amount: z.number().positive(), method: z.enum(['cash', 'bank_transfer', 'upi', 'card', 'cheque', 'other']).default('bank_transfer'), reference: optStr(120) }).parse(req.body);
    const row = await recordPayment(loc(req), idParam(req), b.amount, b.method, b.reference);
    await audit(req, 'payment_recorded', 'invoice', row.id, { amount: b.amount });
    res.json(row);
  }));

  r.post('/invoices/:id/void', h(async (req, res) => {
    const row = found((await query(`UPDATE invoices SET status='void', recurring=NULL, next_run=NULL WHERE id=$1 AND location_id=$2 AND amount_paid=0 RETURNING *`, [idParam(req), loc(req)])).rows[0], 'Unpaid invoice');
    await audit(req, 'voided', 'invoice', row.id);
    res.json(row);
  }));

  /** Estimate → invoice (keeps lines, customer and discount). */
  r.post('/invoices/:id/convert', h(async (req, res) => {
    const est = found(await one(`SELECT * FROM invoices WHERE id=$1 AND location_id=$2 AND kind='estimate'`, [idParam(req), loc(req)]), 'Estimate');
    if (est.status === 'invoiced') throw new HttpError(409, 'This estimate already has an invoice.');
    const inv = await withTransaction(async (db) => {
      const number = await nextNumber(db, loc(req), 'invoice');
      const row = (await db.query(`INSERT INTO invoices(location_id, kind, number, contact_id, title, items, discount_percent, subtotal, tax_total, total, notes, token, parent_id, due_date)
        VALUES ($1,'invoice',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, CURRENT_DATE + 7) RETURNING *`,
        [loc(req), number, est.contact_id, est.title, JSON.stringify(est.items), est.discount_percent, est.subtotal, est.tax_total, est.total, est.notes, token(), est.id])).rows[0];
      await db.query(`UPDATE invoices SET status='invoiced' WHERE id=$1`, [est.id]);
      return row;
    });
    res.status(201).json(inv);
  }));

  r.delete('/invoices/:id', h(async (req, res) => {
    found((await query(`DELETE FROM invoices WHERE id=$1 AND location_id=$2 AND status='draft' RETURNING id`, [idParam(req), loc(req)])).rows[0], 'Draft');
    res.json({ ok: true });
  }));

  r.get('/subscriptions', h(async (req, res) => {
    res.json({ items: (await query(`SELECT i.id, i.number, i.title, i.total, i.recurring, i.next_run, i.status, c.first_name, c.last_name FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id
      WHERE i.location_id=$1 AND i.recurring IS NOT NULL AND i.kind='invoice' ORDER BY i.next_run NULLS LAST`, [loc(req)])).rows });
  }));

  r.get('/transactions', h(async (req, res) => {
    res.json({ items: (await query(`SELECT t.*, i.number, c.first_name, c.last_name FROM transactions t LEFT JOIN invoices i ON i.id=t.invoice_id LEFT JOIN contacts c ON c.id=t.contact_id
      WHERE t.location_id=$1 ORDER BY t.id DESC LIMIT 500`, [loc(req)])).rows });
  }));
  r.post('/transactions/:id/refund', h(async (req, res) => {
    const t = found(await one(`SELECT * FROM transactions WHERE id=$1 AND location_id=$2 AND status='succeeded'`, [idParam(req), loc(req)]), 'Payment');
    await query(`UPDATE transactions SET status='refunded' WHERE id=$1`, [t.id]);
    if (t.invoice_id) await query(`UPDATE invoices SET amount_paid = amount_paid - $2, status = CASE WHEN amount_paid - $2 <= 0 THEN 'sent' ELSE 'partially_paid' END WHERE id=$1`, [t.invoice_id, t.amount]);
    await audit(req, 'refunded', 'transaction', t.id, { amount: t.amount });
    res.json({ ok: true });
  }));

  r.use(crud('/products', 'products', {
    name: str(200).min(1), description: str(4000).default(''), price: z.number().min(0), tax_percent: z.number().min(0).max(100).default(0),
    billing: z.enum(['one_time', 'monthly', 'yearly']).default('one_time'), image_url: optStr(1000), active: z.boolean().default(true),
  }, { search: ['name', 'description'], order: 'name' }));
  r.get('/products-links', (_req, res) => res.json({ base: `${publicOrigin()}/p/buy/` }));
  r.use(crud('/coupons', 'coupons', {
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,30}$/, 'Use letters and numbers only'), percent_off: z.number().min(1).max(100),
    max_uses: z.number().int().positive().nullish(), expires_on: z.string().nullish().transform((v) => v || null), active: z.boolean().default(true),
  }, { order: 'code' }));
  r.use(crud('/documents', 'documents', {
    title: str(200).min(1), body: str(100000).default(''), contact_id: z.number().int().nullish(), is_template: z.boolean().default(false),
  }, { onCreate: () => ({ token: token() }), order: 'id DESC' }));
  r.post('/documents/:id/send', h(async (req, res) => {
    const d = found(await one('SELECT * FROM documents WHERE id=$1 AND location_id=$2', [idParam(req), loc(req)]), 'Document');
    if (!d.contact_id) throw new HttpError(400, 'Pick who should sign it.');
    if (d.status === 'signed') throw new HttpError(409, 'This document is already signed.');
    const link = `${publicOrigin()}/p/doc/${d.token}`;
    await sendMessage({ locationId: loc(req), contactId: d.contact_id, channel: 'email', subject: `Please review and sign: ${d.title}`, body: `Hi {{contact.first_name}},\n\nPlease review and sign "${d.title}": ${link}\n\n{{location.name}}`, userId: uid(req), source: 'documents' });
    await query(`UPDATE documents SET status='sent' WHERE id=$1 AND status='draft'`, [d.id]);
    res.json({ ok: true, link });
  }));

  return r;
}

/** Creates the next invoice for every recurring invoice that is due. Safe to repeat. */
export async function runRecurringInvoices() {
  const due = (await query(`SELECT * FROM invoices WHERE recurring IS NOT NULL AND next_run <= CURRENT_DATE AND status <> 'void'`)).rows;
  for (const inv of due) {
    const child = await withTransaction(async (db) => {
      const number = await nextNumber(db, inv.location_id, 'invoice');
      const row = (await db.query(`INSERT INTO invoices(location_id, kind, number, contact_id, title, items, discount_percent, subtotal, tax_total, total, notes, token, parent_id, status, sent_at, issue_date, due_date)
        VALUES ($1,'invoice',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'sent',now(), CURRENT_DATE, CURRENT_DATE + 7) RETURNING *`,
        [inv.location_id, number, inv.contact_id, inv.title, JSON.stringify(inv.items), inv.discount_percent, inv.subtotal, inv.tax_total, inv.total, inv.notes, token(), inv.id])).rows[0];
      await db.query(`UPDATE invoices SET next_run = next_run + CASE recurring WHEN 'weekly' THEN interval '7 days' WHEN 'monthly' THEN interval '1 month' ELSE interval '1 year' END WHERE id=$1`, [inv.id]);
      return row;
    });
    if (child.contact_id) {
      await sendMessage({ locationId: inv.location_id, contactId: child.contact_id, channel: 'email', subject: `Invoice ${child.number} from {{location.name}}`,
        body: `Hi {{contact.first_name}},\n\nYour ${inv.recurring} invoice ${child.number} for ${money(child.total)}: ${publicOrigin()}/p/invoice/${child.token}\n\n{{location.name}}`, source: 'recurring' }).catch(() => {});
    }
  }
  return due.length;
}
