/**
 * Metrics reporter — one small JSON record per Playwright run.
 * ──────────────────────────────────────────────────────────────────
 * Writes metrics/runs/<time>_<env>_<source>_<rand>.json after every run. The
 * workspace dashboard (scripts/metrics/build-dashboard.mjs, one folder up)
 * reads these from all three repos and turns them into pass-rate trends,
 * unstable-test lists, failure causes and manual-effort-saved figures.
 *
 * The SAME file lives in SphereWebAutomation, EkshamataWebAutomation and
 * CBPAutomation — keep the copies identical.
 *
 * Usage in playwright.config.ts:
 *   ['./reporters/metrics-reporter.ts', { project: 'ekshamata' }]
 *
 * In CI the record goes to metrics/ci-runs/ instead, which each job uploads as a
 * small "metrics-…" artifact; `npm run metrics:pull` in the workspace downloads
 * them into metrics/runs/.
 *
 * Skipped (nothing written) when:
 *   • METRICS=off
 *   • no test actually ran
 *   • every test belonged to an on-demand project (helpers / queues / setup)
 *
 * Secrets: error text is cut to its first lines and every secret-looking env
 * value (PASSWORD / TOKEN / COOKIE / SECRET) is masked before it is written.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Reporter, FullConfig, Suite, TestCase, TestResult, FullResult } from '@playwright/test/reporter';

/** Projects that are tooling, not tests — a run made only of these is not recorded. */
const NON_TEST_PROJECTS = new Set(['helpers', 'queues', 'setup']);
const MASK = '••••••';
const KNOWN_PASSWORDS = ['Sunbird@123', 'Sample@123', 'Aastrika@123'];

type Status = 'passed' | 'failed' | 'flaky' | 'skipped';

function envOf(baseURL: string): { env: string; host: string } {
  let host = '';
  try { host = new URL(baseURL).hostname; } catch { /* not a URL */ }
  const h = host.toLowerCase();
  const env = !h ? 'unknown'
    : h === 'localhost' || h === '127.0.0.1' ? 'local'
    : h.includes('staging') ? 'staging'
    : /(^|[.-])uat([.-]|$)/.test(h) ? 'uat'
    : 'production';
  return { env, host };
}

function secrets(): string[] {
  const out = new Set(KNOWN_PASSWORDS);
  for (const [k, v] of Object.entries(process.env)) {
    if (/PASSWORD|TOKEN|COOKIE|SECRET/i.test(k) && v && v.trim().length >= 4) out.add(v.trim());
  }
  return [...out].sort((a, b) => b.length - a.length);
}

function cleanError(raw: string, hide: string[]): string {
  let s = raw.replace(/\x1b\[[0-9;]*m/g, '');
  for (const v of hide) s = s.split(v).join(MASK);
  // first few meaningful lines are enough to classify and recognise a failure
  return s.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean).slice(0, 4).join('\n').slice(0, 400);
}

class MetricsReporter implements Reporter {
  private project: string;
  private config!: FullConfig;
  private configDir = process.cwd();
  private startedAt = new Date();
  private results = new Map<TestCase, TestResult[]>();

  constructor(options: { project?: string } = {}) {
    this.project = options.project || process.env.METRICS_PROJECT || path.basename(process.cwd()).toLowerCase();
  }

  printsToStdio() { return false; }

  onBegin(config: FullConfig, _suite: Suite) {
    this.config = config;
    if (config.configFile) this.configDir = path.dirname(config.configFile);
    this.startedAt = new Date();
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const list = this.results.get(test) || [];
    list.push(result);
    this.results.set(test, list);
  }

  onEnd(result: FullResult) {
    if (process.env.METRICS === 'off') return;
    try { this.write(result); } catch (e) {
      // never fail a test run because metrics could not be written
      console.warn(`⚠  metrics-reporter: ${(e as Error).message}`);
    }
  }

  private write(result: FullResult) {
    const hide = secrets();
    const tests: any[] = [];
    for (const [test, runs] of this.results) {
      const pwProject = test.parent.project()?.name || '';
      const outcome = test.outcome();
      const status: Status = outcome === 'expected' ? 'passed' : outcome === 'flaky' ? 'flaky' : outcome === 'skipped' ? 'skipped' : 'failed';
      const last = runs[runs.length - 1];
      const file = path.relative(this.configDir, test.location.file).split(path.sep).join('/').replace(/^tests\//, '');
      const org = (file.match(/(?:^|\/)orgs\/([^/.]+)/) || [])[1] || '';
      const issue = test.annotations.filter((a) => a.type === 'issue').map((a) => a.description).filter(Boolean).join(', ');
      const cause = test.annotations.find((a) => a.type === 'cause')?.description || '';
      const errRaw = status === 'failed' || status === 'flaky'
        ? (runs.find((r) => r.error)?.error?.message || last?.errors?.map((e) => e.message).join('\n') || '')
        : '';
      tests.push({
        f: file,
        l: test.location.line,
        t: test.titlePath().slice(3).join(' › '),
        p: pwProject,
        s: status,
        d: runs.reduce((sum, r) => sum + (r.duration || 0), 0),
        r: Math.max(0, runs.length - 1),
        ...(org ? { o: org } : {}),
        ...((test as any).tags?.length ? { g: (test as any).tags } : {}),
        ...(issue ? { i: issue } : {}),
        ...(cause ? { c: cause } : {}),
        ...(errRaw ? { e: cleanError(errRaw, hide) } : {}),
      });
    }

    const ran = tests.filter((t) => t.s !== 'skipped');
    if (!ran.length) return;
    if (tests.every((t) => NON_TEST_PROJECTS.has(t.p))) return;

    const baseURL = process.env.BASE_URL || (this.config.projects.find((p) => p.use?.baseURL)?.use?.baseURL as string) || '';
    const { env, host } = envOf(baseURL);
    const ci = !!process.env.GITHUB_ACTIONS;
    const counts = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
    for (const t of tests) counts[t.s as Status]++;

    const endedAt = new Date();
    const record = {
      v: 1,
      project: this.project,
      startedAt: this.startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationMs: Math.round(result.duration ?? endedAt.getTime() - this.startedAt.getTime()),
      status: result.status,                       // passed | failed | timedout | interrupted
      env,
      host,
      source: ci ? 'ci' : 'local',
      ...(ci ? {
        ci: {
          workflow: process.env.GITHUB_WORKFLOW || '',
          job: process.env.GITHUB_JOB || '',
          runId: process.env.GITHUB_RUN_ID || '',
          runNumber: process.env.GITHUB_RUN_NUMBER || '',
          event: process.env.GITHUB_EVENT_NAME || '',
          repo: process.env.GITHUB_REPOSITORY || '',
        },
      } : {}),
      pwProjects: [...new Set(tests.map((t) => t.p))],
      specFiles: new Set(tests.map((t) => t.f)).size,
      org: process.env.CREATE_ORG || process.env.ORG || '',
      counts,
      tests,
    };

    // CI writes to its own folder, which the job uploads; local records stay in runs/.
    const dir = path.join(this.configDir, 'metrics', ci ? 'ci-runs' : 'runs');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = this.startedAt.toISOString().replace(/[:.]/g, '-');
    const name = `${stamp}_${env}_${record.source}_${Math.random().toString(36).slice(2, 8)}.json`;
    fs.writeFileSync(path.join(dir, name), JSON.stringify(record));
  }
}

export default MetricsReporter;
