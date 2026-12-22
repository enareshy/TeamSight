/** Background work: workflow waits, scheduled campaigns and posts, recurring invoices, birthdays. */
import { runDueWorkflows, runBirthdays } from './automation.js';
import { runScheduledMarketing } from './routes/marketing.js';
import { runRecurringInvoices } from './routes/payments.js';

let lastDaily = '';

export async function tick() {
  const out = { workflows: await runDueWorkflows(), marketing: await runScheduledMarketing(), recurring: 0, birthdays: 0 };
  const today = new Date().toISOString().slice(0, 10);
  if (today !== lastDaily) {
    lastDaily = today;
    out.recurring = await runRecurringInvoices();
    out.birthdays = await runBirthdays();
  }
  return out;
}

export function startRunner(intervalMs = 30_000) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { console.error('[runner]', (e as Error).message); } finally { busy = false; }
  }, intervalMs);
  t.unref();
  return t;
}
