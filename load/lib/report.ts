import { BASE_URL, BUDGET_MS, CFG } from './config.ts';

/**
 * handleSummary → three outputs:
 *   stdout                                a per-endpoint table
 *   load/reports/<run>.json               raw k6 summary
 *   load/reports/<run>.html               Tarento-branded report (no logo)
 */
export function buildSummary(data: any, scenario: string, note: string) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const run = `${scenario}-${CFG.profile}-${ts}`;
  const rows = endpointRows(data);
  const html = renderHtml(data, rows, scenario, note);
  return {
    stdout: renderText(data, rows, scenario, note),
    [`load/reports/${run}.json`]: JSON.stringify(data, null, 2),
    [`load/reports/${run}.html`]: html,
    'load/reports/latest.html': html,
  };
}

interface Row {
  name: string;
  count: number;
  avg: number;
  p95: number;
  p99: number;
  max: number;
  errRate: number;
  budget: number;
  ok: boolean;
}

function endpointRows(data: any): Row[] {
  const rows: Row[] = [];
  for (const [name, budget] of Object.entries(BUDGET_MS)) {
    const d = data.metrics[`http_req_duration{name:${name}}`];
    const f = data.metrics[`http_req_failed{name:${name}}`];
    if (!d || !d.values || !d.values.count) continue;
    const thresholdsOk = [d, f].every((m) => !m?.thresholds || Object.values(m.thresholds).every((t: any) => t.ok));
    rows.push({
      name,
      count: d.values.count,
      avg: d.values.avg,
      p95: d.values['p(95)'],
      p99: d.values['p(99)'],
      max: d.values.max,
      errRate: f?.values?.rate ?? 0,
      budget,
      ok: thresholdsOk,
    });
  }
  return rows;
}

function totals(data: any) {
  const m = data.metrics;
  const allOk = Object.values(m).every((x: any) => !x.thresholds || Object.values(x.thresholds).every((t: any) => t.ok));
  return {
    reqs: m.http_reqs?.values?.count ?? 0,
    rps: m.http_reqs?.values?.rate ?? 0,
    p95: m.http_req_duration?.values?.['p(95)'] ?? 0,
    errRate: m.http_req_failed?.values?.rate ?? 0,
    checks: m.checks?.values?.rate ?? 0,
    vusMax: m.vus_max?.values?.max ?? 0,
    iterations: m.iterations?.values?.count ?? 0,
    durationS: (data.state?.testRunDurationMs ?? 0) / 1000,
    allOk,
  };
}

const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${Math.round(n)}ms`);
const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const pad = (s: string | number, w: number) => String(s).padEnd(w);
const lpad = (s: string | number, w: number) => String(s).padStart(w);

function failedChecks(data: any): { name: string; fails: number; passes: number }[] {
  const out: { name: string; fails: number; passes: number }[] = [];
  const walk = (g: any) => {
    for (const c of g.checks || []) if (c.fails > 0) out.push({ name: c.name, fails: c.fails, passes: c.passes });
    for (const sg of g.groups || []) walk(sg);
  };
  walk(data.root_group || {});
  const merged = new Map<string, { name: string; fails: number; passes: number }>();
  for (const c of out) {
    const m = merged.get(c.name) || { name: c.name, fails: 0, passes: 0 };
    m.fails += c.fails;
    m.passes += c.passes;
    merged.set(c.name, m);
  }
  return [...merged.values()];
}

function renderText(data: any, rows: Row[], scenario: string, note: string): string {
  const t = totals(data);
  const lines = [
    '',
    `Sphere load test — ${scenario} / ${CFG.profile} — ${BASE_URL}`,
    `${t.allOk ? 'PASSED' : 'FAILED'}  ${t.reqs} requests, ${t.rps.toFixed(1)} req/s, peak ${t.vusMax} VUs, ` +
      `${t.iterations} sessions, ${t.durationS.toFixed(0)}s, p95 ${ms(t.p95)}, errors ${pct(t.errRate)}, checks ${pct(t.checks)}`,
    ...(note ? [`NOTE: ${note}`] : []),
    '',
    `${pad('endpoint', 20)}${lpad('reqs', 7)}${lpad('avg', 9)}${lpad('p95', 9)}${lpad('p99', 9)}${lpad('max', 9)}${lpad('budget', 9)}${lpad('errors', 9)}  result`,
    ...rows.map(
      (r) =>
        `${pad(r.name, 20)}${lpad(r.count, 7)}${lpad(ms(r.avg), 9)}${lpad(ms(r.p95), 9)}${lpad(ms(r.p99), 9)}${lpad(ms(r.max), 9)}` +
        `${lpad(ms(r.budget), 9)}${lpad(pct(r.errRate), 9)}  ${r.ok ? 'ok' : 'FAIL'}`,
    ),
  ];
  const fc = failedChecks(data);
  if (fc.length) lines.push('', 'Failed checks:', ...fc.map((c) => `  ${c.name}: ${c.fails} failed / ${c.passes} passed`));
  lines.push('', 'Report: load/reports/latest.html', '');
  return lines.join('\n');
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

function renderHtml(data: any, rows: Row[], scenario: string, note: string): string {
  const t = totals(data);
  const fc = failedChecks(data);
  const maxP95 = Math.max(1, ...rows.map((r) => Math.max(r.p95, r.budget)));
  const badge = (ok: boolean) => `<span class="badge ${ok ? 'ok' : 'bad'}">${ok ? '✓ Pass' : '✕ Fail'}</span>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sphere load test</title>
<link href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap" rel="stylesheet">
<style>
:root{--navy:#17283C;--teal:#1E8F8E;--teal50:#E3F7F6;--gold:#F0A500;--gold50:#FEF6E0;--bg:#F6F7F9;--line:#D8DEE5;--mid:#7C8696;--ink:#0D1218;--ok:#15803D;--okbg:#DCFCE7;--bad:#B91C1C;--badbg:#FEE2E2}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 'Open Sans',system-ui,sans-serif}
header{background:var(--navy);color:#fff;padding:28px 16px;border-bottom:4px solid var(--teal)}
.wrap{max-width:1280px;margin:0 auto;padding:0 16px}h1{margin:0;font-size:28px;font-weight:700}
.sub{color:#C9D3DE;font-size:14px;margin-top:4px}main{padding:24px 0 48px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:24px}
.kpi{background:#fff;border:1px solid var(--line);border-radius:8px;padding:16px}
.kpi .v{font-size:24px;font-weight:700;color:var(--navy)}.kpi .l{font-size:12px;color:var(--mid);font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.kpi.gold{border:2px solid var(--gold);background:var(--gold50)}
h2{font-size:20px;color:var(--navy);margin:28px 0 12px;padding-left:10px;border-left:4px solid var(--teal)}
.card{background:#fff;border:1px solid var(--line);border-radius:8px;overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}th{background:var(--navy);color:#fff;text-align:left;padding:10px 12px;font-weight:600;white-space:nowrap}
td{padding:9px 12px;border-top:1px solid var(--line);vertical-align:middle;white-space:nowrap}tr:nth-child(even) td{background:var(--bg)}
td.n{text-align:right;font-variant-numeric:tabular-nums}
.badge{display:inline-block;padding:2px 10px;border-radius:9999px;font-size:12px;font-weight:600}
.badge.ok{background:var(--okbg);color:var(--ok)}.badge.bad{background:var(--badbg);color:var(--bad)}
.bar{position:relative;height:10px;background:var(--bg);border-radius:9999px;min-width:140px}
.bar i{position:absolute;left:0;top:0;bottom:0;border-radius:9999px;background:var(--teal)}.bar i.over{background:var(--bad)}
.bar b{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--navy)}
.note{background:var(--teal50);border-left:4px solid var(--teal);padding:12px 16px;border-radius:6px;margin-bottom:16px}
.meta{font-size:13px;color:var(--mid)}
</style></head><body>
<header><div class="wrap"><h1>Sphere API load test</h1>
<div class="sub">${esc(scenario)} · profile <b>${esc(CFG.profile)}</b> · ${esc(BASE_URL)} · ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC</div></div></header>
<main class="wrap">
${note ? `<div class="note">${esc(note)}</div>` : ''}
<div class="kpis">
<div class="kpi gold"><div class="l">Result</div><div class="v">${t.allOk ? 'Passed' : 'Failed'}</div></div>
<div class="kpi"><div class="l">Requests</div><div class="v">${t.reqs.toLocaleString()}</div></div>
<div class="kpi"><div class="l">Throughput</div><div class="v">${t.rps.toFixed(1)}/s</div></div>
<div class="kpi"><div class="l">Peak users</div><div class="v">${t.vusMax}</div></div>
<div class="kpi"><div class="l">p95 overall</div><div class="v">${ms(t.p95)}</div></div>
<div class="kpi"><div class="l">Error rate</div><div class="v">${pct(t.errRate)}</div></div>
<div class="kpi"><div class="l">Checks passed</div><div class="v">${pct(t.checks)}</div></div>
<div class="kpi"><div class="l">Duration</div><div class="v">${t.durationS.toFixed(0)}s</div></div>
</div>
<h2>Per endpoint</h2>
<div class="card"><table><thead><tr><th>Endpoint</th><th>Requests</th><th>Avg</th><th>p95</th><th>p99</th><th>Max</th><th>Budget (p95)</th><th>p95 vs budget</th><th>Errors</th><th>Result</th></tr></thead><tbody>
${rows
  .map(
    (r) => `<tr><td><b>${esc(r.name)}</b></td><td class="n">${r.count}</td><td class="n">${ms(r.avg)}</td><td class="n">${ms(r.p95)}</td><td class="n">${ms(r.p99)}</td><td class="n">${ms(r.max)}</td><td class="n">${ms(r.budget)}</td>
<td><div class="bar" title="p95 ${ms(r.p95)} / budget ${ms(r.budget)}"><i class="${r.p95 > r.budget ? 'over' : ''}" style="width:${((Math.min(r.p95, maxP95) / maxP95) * 100).toFixed(1)}%"></i><b style="left:${((r.budget / maxP95) * 100).toFixed(1)}%"></b></div></td>
<td class="n">${pct(r.errRate)}</td><td>${badge(r.ok)}</td></tr>`,
  )
  .join('\n')}
</tbody></table></div>
<p class="meta">Bar = p95 response time; dark marker = budget. Red bar = over budget.</p>
${
  fc.length
    ? `<h2>Failed checks</h2><div class="card"><table><thead><tr><th>Check</th><th>Failed</th><th>Passed</th></tr></thead><tbody>
${fc.map((c) => `<tr><td>${esc(c.name)}</td><td class="n">${c.fails}</td><td class="n">${c.passes}</td></tr>`).join('')}</tbody></table></div>`
    : ''
}
<p class="meta">Peak VUs setting ${CFG.peakVus} · think ×${CFG.think} · ${CFG.progressUpdates} progress updates/session · ${CFG.telemetryPerStep} telemetry/step · ${t.iterations} sessions</p>
</main></body></html>`;
}
