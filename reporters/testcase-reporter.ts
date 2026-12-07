/**
 * Test-case sheet reporter — one Excel workbook per run, in the team's
 * test-case format:
 *
 *   Suite | Test Case ID | Module | Test Case Description | Expected Result | Status
 *
 * Writes test-reports/test-cases/TestCases_<spec or "run">_<time>.xlsx and a
 * copy at test-reports/test-cases/latest.xlsx. Every `playwright test` call
 * writes one, so every runner script, npm script and Run Console run does too.
 *
 * The SAME file lives in SphereWebAutomation, EkshamataWebAutomation and
 * CBPAutomation — keep the copies identical.
 *
 * How each column is filled (an annotation on the test always wins):
 *   Suite          spec file, in words           ("Course Complete", "Org – BNRC")
 *   Test Case ID   { type: 'tc' } or a tag like @MP-001, else <SPEC>-<nnn>
 *                  numbered by position in the spec file
 *   Module         { type: 'module' }, else the innermost test.describe(), else the Suite
 *   Description    { type: 'description' }, else "Verify that <test title>"
 *   Expected       { type: 'expected' }, else derived from the test title
 *   Status         Pass / Fail / Timed Out / Skipped / Flaky
 *
 *   test('Home tab navigates to home', {
 *     tag: '@MP-003',
 *     annotation: { type: 'expected', description: 'URL is /page/home and the Programs dashboard loads' },
 *   }, async ({ page }) => { … });
 *
 * Sheets: "Test Cases" (the format above), "Summary" (counts per suite),
 * "Failures" (why each failed test failed). Set TESTCASE_SHEET=off to skip.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Reporter, FullConfig, Suite, TestCase, TestResult, FullResult } from '@playwright/test/reporter';

const NON_TEST_PROJECTS = new Set(['helpers', 'queues', 'setup']);
const MASK = '••••••';
const KNOWN_PASSWORDS = ['Sunbird@123', 'Sample@123', 'Aastrika@123'];

// Colours: header navy taken from the team's test-case sheet.
const HEADER = 'FF1F3864';
const WHITE = 'FFFFFFFF';
const BORDER = 'FFBFC7D5';
const ZEBRA = 'FFF5F7FA';
const STATUS_FILL: Record<string, string> = {
  Pass: 'FFC6EFCE', Fail: 'FFFFC7CE', 'Timed Out': 'FFFFC7CE', Skipped: 'FFEDEDED', Flaky: 'FFFFEB9C',
};
const STATUS_FONT: Record<string, string> = {
  Pass: 'FF006100', Fail: 'FF9C0006', 'Timed Out': 'FF9C0006', Skipped: 'FF595959', Flaky: 'FF9C5700',
};

type Status = 'Pass' | 'Fail' | 'Timed Out' | 'Skipped' | 'Flaky';
interface Row {
  suite: string; id: string; module: string; description: string; expected: string; status: Status;
  file: string; line: number; col: number; project: string; error: string; duration: number;
}

/** "course-complete" / "CourseComplete" / "orgs/BNRC" → "Course Complete" / "Org – BNRC" */
function suiteName(file: string): string {
  const parts = file.replace(/\.(spec|test|setup)\.[jt]s$/, '').replace(/\.api$/, ' API').split('/');
  const words = (s: string) => s
    .replace(/^_+/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const name = words(parts.pop() || file);
  const dirs = parts.map((d) => (d === 'orgs' ? 'Org' : d.toLowerCase() === 'api' ? 'API' : words(d)));
  return [...dirs, name].join(' – ');
}

/** "CourseComplete.spec.ts" → "COURSECOMPLETE", "orgs/BNRC.spec.ts" → "BNRC" */
function idPrefix(file: string): string {
  const base = (file.split('/').pop() || file).replace(/\.(spec|test|setup)\.[jt]s$/, '').replace(/^_+/, '');
  return base.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toUpperCase().slice(0, 24) || 'TC';
}

/** Turn a test title into an expected-result sentence. */
function deriveExpected(title: string): string {
  let t = title.split(' › ').pop() || title;
  t = t.replace(/^(verify|check|test|ensure|validate)(s)?\s+(that\s+)?/i, '').replace(/^should\s+/i, '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : title;
}

/** Turn a test title into a test-case description: "Verify that <title>". */
function deriveDescription(title: string): string {
  const t = title.trim();
  if (/^(verify|check|validate|ensure)\b/i.test(t)) return t.charAt(0).toUpperCase() + t.slice(1);
  // title kept as written: its capitals are usually page / element names
  return `Verify that ${t}`;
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
  return s.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean).slice(0, 8).join('\n').slice(0, 1500);
}

class TestCaseReporter implements Reporter {
  private configDir = process.cwd();
  private startedAt = new Date();
  private baseURL = '';
  private results = new Map<TestCase, TestResult[]>();
  private order = new Map<string, TestCase[]>();   // spec file → tests in source order

  printsToStdio() { return false; }

  onBegin(config: FullConfig, suite: Suite) {
    if (config.configFile) this.configDir = path.dirname(config.configFile);
    this.startedAt = new Date();
    this.baseURL = process.env.BASE_URL || (config.projects.find((p) => p.use?.baseURL)?.use?.baseURL as string) || '';
    // Number tests by their position in the spec file — the same test keeps the
    // same ID across browsers/projects.
    const seen = new Set<string>();
    for (const t of suite.allTests()) {
      const file = this.rel(t.location.file);
      const key = `${file}|${t.location.line}|${t.location.column}|${t.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!this.order.has(file)) this.order.set(file, []);
      this.order.get(file)!.push(t);
    }
    for (const list of this.order.values()) list.sort((a, b) => a.location.line - b.location.line || a.location.column - b.location.column);
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const list = this.results.get(test) || [];
    list.push(result);
    this.results.set(test, list);
  }

  async onEnd(result: FullResult) {
    if (process.env.TESTCASE_SHEET === 'off') return;
    try { await this.write(result); } catch (e) {
      console.warn(`⚠  testcase-reporter: ${(e as Error).message}`);
    }
  }

  private rel(file: string) {
    return path.relative(this.configDir, file).split(path.sep).join('/').replace(/^tests\//, '');
  }

  private rows(): Row[] {
    const hide = secrets();
    const rows: Row[] = [];
    for (const [test, runs] of this.results) {
      const project = test.parent.project()?.name || '';
      if (NON_TEST_PROJECTS.has(project)) continue;
      const file = this.rel(test.location.file);
      const ann = (type: string) => test.annotations.find((a) => a.type === type)?.description?.trim() || '';
      const tagId = ((test as any).tags as string[] | undefined || []).map((t) => t.replace(/^@/, '')).find((t) => /^[A-Z][A-Z0-9]*-\d+[A-Z]?$/i.test(t));
      const index = (this.order.get(file) || []).findIndex((t) => t.location.line === test.location.line && t.location.column === test.location.column && t.title === test.title);
      const id = ann('tc') || tagId || `${idPrefix(file)}-${String(index + 1 || rows.length + 1).padStart(3, '0')}`;
      // titlePath: ['', project, file, ...describes, title]
      const describes = test.titlePath().slice(3, -1).filter(Boolean);
      const suite = suiteName(file);
      const outcome = test.outcome();
      const last = runs[runs.length - 1];
      const status: Status = outcome === 'skipped' ? 'Skipped'
        : outcome === 'flaky' ? 'Flaky'
        : outcome === 'expected' ? 'Pass'
        : last?.status === 'timedOut' ? 'Timed Out' : 'Fail';
      const errRaw = status === 'Fail' || status === 'Timed Out' || status === 'Flaky'
        ? (runs.find((r) => r.error)?.error?.message || last?.errors?.map((e) => e.message).join('\n') || '') : '';
      rows.push({
        suite,
        id,
        // nested describes: the outer one usually just names the spec, so the
        // innermost section is the module ("Hero Banner", "Footer - Quick Links")
        module: ann('module') || describes[describes.length - 1] || suite,
        description: ann('description') || deriveDescription(test.title),
        expected: ann('expected') || deriveExpected(test.title),
        status,
        file, line: test.location.line, col: test.location.column, project,
        error: errRaw ? cleanError(errRaw, hide) : '',
        duration: runs.reduce((s, r) => s + (r.duration || 0), 0),
      });
    }
    rows.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col || a.project.localeCompare(b.project));
    // Same test on several browsers → keep the ID unique by naming the browser.
    const projectsPerId = new Map<string, Set<string>>();
    for (const r of rows) { if (!projectsPerId.has(r.id)) projectsPerId.set(r.id, new Set()); projectsPerId.get(r.id)!.add(r.project); }
    for (const r of rows) if ((projectsPerId.get(r.id)?.size || 0) > 1) r.id = `${r.id} (${r.project})`;
    return rows;
  }

  private async write(result: FullResult) {
    const rows = this.rows();
    if (!rows.length) return;
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Aastrika test automation';
    wb.created = this.startedAt;

    const border = { style: 'thin' as const, color: { argb: BORDER } };
    const borders = { top: border, left: border, bottom: border, right: border };
    const styleHeader = (row: any, height = 24) => {
      row.height = height;
      row.eachCell((c: any) => {
        c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: WHITE } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER } };
        c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        c.border = borders;
      });
    };

    // ── Sheet 1: Test Cases — the team format ─────────────────────────
    const ws = wb.addWorksheet('Test Cases', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Suite', key: 'suite', width: 24 },
      { header: 'Test Case ID', key: 'id', width: 18 },
      { header: 'Module', key: 'module', width: 30 },
      { header: 'Test Case Description', key: 'description', width: 60 },
      { header: 'Expected Result', key: 'expected', width: 55 },
      { header: 'Status', key: 'status', width: 12 },
    ];
    styleHeader(ws.getRow(1));
    rows.forEach((r, i) => {
      const row = ws.addRow({ suite: r.suite, id: r.id, module: r.module, description: r.description, expected: r.expected, status: r.status });
      row.eachCell((c) => {
        c.font = { name: 'Calibri', size: 11 };
        c.alignment = { vertical: 'top', wrapText: true };
        c.border = borders;
        if (i % 2 === 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
      });
      const s = row.getCell('status');
      s.font = { name: 'Calibri', size: 11, bold: true, color: { argb: STATUS_FONT[r.status] } };
      s.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: STATUS_FILL[r.status] } };
      s.alignment = { vertical: 'top', horizontal: 'center' };
      if (r.error) row.getCell('description').note = r.error;
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: 6 } };

    // ── Sheet 2: Summary ──────────────────────────────────────────────
    const count = (list: Row[], s: Status) => list.filter((r) => r.status === s).length;
    const sum = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 1 }] });
    sum.columns = [
      { header: 'Suite', key: 'suite', width: 30 },
      { header: 'Total', key: 'total', width: 9 },
      { header: 'Pass', key: 'pass', width: 9 },
      { header: 'Fail', key: 'fail', width: 9 },
      { header: 'Skipped', key: 'skip', width: 10 },
      { header: 'Pass %', key: 'rate', width: 10 },
    ];
    styleHeader(sum.getRow(1));
    const suites = [...new Set(rows.map((r) => r.suite))];
    const addSum = (label: string, list: Row[], bold = false) => {
      const ran = list.filter((r) => r.status !== 'Skipped').length;
      const pass = count(list, 'Pass') + count(list, 'Flaky');
      const row = sum.addRow({ suite: label, total: list.length, pass, fail: count(list, 'Fail') + count(list, 'Timed Out'), skip: count(list, 'Skipped'), rate: ran ? pass / ran : null });
      row.eachCell((c) => { c.font = { name: 'Calibri', size: 11, bold }; c.border = borders; });
      row.getCell('rate').numFmt = '0.0%';
    };
    for (const s of suites) addSum(s, rows.filter((r) => r.suite === s));
    addSum('Total', rows, true);
    sum.addRow([]);
    const info: [string, string][] = [
      ['Run started', this.startedAt.toLocaleString('en-IN')],
      ['Environment', this.baseURL || '—'],
      ['Overall result', result.status.toUpperCase()],
      ['Duration', `${Math.round((result.duration ?? Date.now() - this.startedAt.getTime()) / 1000)} s`],
    ];
    for (const [k, v] of info) { const row = sum.addRow([k, v]); row.getCell(1).font = { name: 'Calibri', size: 11, bold: true }; sum.mergeCells(row.number, 2, row.number, 6); }

    // ── Sheet 3: Failures ─────────────────────────────────────────────
    const failed = rows.filter((r) => r.error);
    const fs3 = wb.addWorksheet('Failures', { views: [{ state: 'frozen', ySplit: 1 }] });
    fs3.columns = [
      { header: 'Test Case ID', key: 'id', width: 18 },
      { header: 'Test Case Description', key: 'description', width: 50 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Reason', key: 'error', width: 90 },
      { header: 'Spec (file:line)', key: 'where', width: 34 },
    ];
    styleHeader(fs3.getRow(1));
    if (!failed.length) fs3.addRow({ id: '—', description: 'No failures in this run' });
    for (const r of failed) {
      const row = fs3.addRow({ id: r.id, description: r.description, status: r.status, error: r.error, where: `tests/${r.file}:${r.line}` });
      row.eachCell((c) => { c.font = { name: 'Calibri', size: 10 }; c.alignment = { vertical: 'top', wrapText: true }; c.border = borders; });
      row.getCell('error').font = { name: 'Consolas', size: 9 };
      const s = row.getCell('status');
      s.font = { name: 'Calibri', size: 10, bold: true, color: { argb: STATUS_FONT[r.status] } };
      s.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: STATUS_FILL[r.status] } };
    }

    // ── Save ──────────────────────────────────────────────────────────
    const dir = path.join(this.configDir, 'test-reports', 'test-cases');
    fs.mkdirSync(dir, { recursive: true });
    const files = [...new Set(rows.map((r) => r.file))];
    const label = files.length === 1 ? idPrefix(files[0]).toLowerCase() : 'run';
    const stamp = this.startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = path.join(dir, `TestCases_${label}_${stamp}.xlsx`);
    await wb.xlsx.writeFile(file);
    try { fs.copyFileSync(file, path.join(dir, 'latest.xlsx')); } catch { /* latest.xlsx open in Excel — the dated file is still written */ }
    const pass = count(rows, 'Pass') + count(rows, 'Flaky');
    const fail = count(rows, 'Fail') + count(rows, 'Timed Out');
    console.log(`\n📋 Test cases sheet: ${file}\n   ${rows.length} test cases · ✓ ${pass} pass · ✗ ${fail} fail · ⊘ ${count(rows, 'Skipped')} skipped\n`);
  }
}

export default TestCaseReporter;
