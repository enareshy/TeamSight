import { escapeHtml as e } from '../util.js';

/** Shared shell for every public page (booking, forms, invoices, sites...). No JavaScript unless a page adds it. */
export function page(title: string, body: string, opts: { color?: string; head?: string; embed?: boolean; description?: string } = {}) {
  const c = opts.color && /^#[0-9a-f]{3,8}$/i.test(opts.color) ? opts.color : '#6d5efc';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(title)}</title>${opts.description ? `<meta name="description" content="${e(opts.description)}">` : ''}
<style>
:root{--accent:${c};--ink:#17181d;--muted:#5d6170;--line:#e4e5ea;--bg:#f6f7f9}
*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink);background:${opts.embed ? 'transparent' : 'var(--bg)'};line-height:1.5}
.wrap{max-width:760px;margin:0 auto;padding:${opts.embed ? '8px' : '40px 20px'}}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:28px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
h1{font-size:26px;margin:0 0 6px}h2{font-size:20px;margin:24px 0 8px}p{margin:0 0 12px}.muted{color:var(--muted)}
label{display:block;font-weight:600;font-size:14px;margin:14px 0 6px}
input,select,textarea{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:#fff}
textarea{min-height:110px}
button,.btn{display:inline-block;background:var(--accent);color:#fff;border:0;border-radius:10px;padding:12px 20px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none;margin-top:16px}
.btn.ghost{background:transparent;color:var(--accent);border:1px solid var(--accent)}
.slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px}
.slots button{margin:0;background:#fff;color:var(--accent);border:1px solid var(--accent);padding:9px}
table{width:100%;border-collapse:collapse;margin:16px 0}td,th{padding:9px 6px;border-bottom:1px solid var(--line);text-align:left;font-size:14px}th{color:var(--muted);font-weight:600}
.r{text-align:right}.tot td{font-weight:700;border:0}.badge{display:inline-block;padding:3px 10px;border-radius:99px;background:#eef;color:var(--accent);font-size:12px;font-weight:700;text-transform:uppercase}
.stars{font-size:34px;letter-spacing:6px}.stars a{text-decoration:none;color:#f2b01e}
.hero{padding:72px 24px;text-align:center;background:var(--accent);color:#fff}.hero h1{font-size:40px}.hero .btn{background:#fff;color:var(--accent)}
.section{max-width:980px;margin:0 auto;padding:48px 20px}.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px}
.feature{background:#fff;border:1px solid var(--line);border-radius:14px;padding:20px}.center{text-align:center}
.error{background:#fde8e6;color:#8c2016;padding:10px 12px;border-radius:10px;margin:10px 0}
.footer{text-align:center;color:var(--muted);font-size:12px;padding:24px}
.lesson-list a{display:block;padding:8px 0;color:var(--ink)}.done{color:#18864b}
</style>${opts.head ?? ''}</head><body>${body}${opts.embed ? '' : '<div class="footer">Powered by TeamSight</div>'}</body></html>`;
}

export const notFound = (what = 'page') => page('Not found', `<div class="wrap"><div class="card"><h1>This ${e(what)} is not available</h1><p class="muted">The link may be old or the page was taken offline.</p></div></div>`);
