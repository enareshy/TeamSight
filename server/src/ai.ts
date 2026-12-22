/**
 * AI for one sub-account. Each account brings its own key (Settings > Integrations > AI), so no AI key
 * lives in the server's environment. Without a key every AI button falls back to a template filled
 * only from the account's own records, and says so.
 */
import { one, query } from './db.js';
import { decrypt } from './util.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';

export interface AiResult { text: string; source: 'model' | 'template'; note?: string }

async function settings(locationId: number) {
  const row = await one(`SELECT settings, secrets FROM integrations WHERE location_id=$1 AND kind='ai'`, [locationId]);
  if (!row?.secrets) return null;
  const secrets = JSON.parse(decrypt(row.secrets));
  if (!secrets.apiKey) return null;
  return { apiKey: secrets.apiKey as string, model: (row.settings?.model as string) || DEFAULT_MODEL, endpoint: (row.settings?.endpoint as string) || 'https://api.anthropic.com/v1/messages' };
}

export async function aiConfigured(locationId: number) {
  return !!(await settings(locationId));
}

export async function generate(locationId: number, opts: { system: string; prompt: string; fallback: () => string; maxTokens?: number }): Promise<AiResult> {
  const s = await settings(locationId);
  if (!s) return { text: opts.fallback(), source: 'template', note: 'Add your AI key in Settings > Integrations to get AI-written text.' };
  try {
    const res = await fetch(s.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': s.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: s.model, max_tokens: opts.maxTokens ?? 800, system: opts.system, messages: [{ role: 'user', content: opts.prompt }] }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`AI provider answered ${res.status}`);
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    const text = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    if (!text) throw new Error('Empty answer');
    await query(`UPDATE integrations SET settings = settings || jsonb_build_object('calls', COALESCE((settings->>'calls')::int,0)+1) WHERE location_id=$1 AND kind='ai'`, [locationId]);
    return { text, source: 'model' };
  } catch (e) {
    return { text: opts.fallback(), source: 'template', note: `The AI call failed (${(e as Error).message}); this is the template instead.` };
  }
}

/** Knowledge base text an agent may use in replies. */
export async function knowledge(locationId: number) {
  const rows = (await query('SELECT title, body FROM kb_entries WHERE location_id=$1 ORDER BY id', [locationId])).rows;
  return rows.map((r) => `## ${r.title}\n${r.body}`).join('\n\n').slice(0, 20000);
}
