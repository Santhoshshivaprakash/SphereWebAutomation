#!/usr/bin/env node
/**
 * Runs a k6 load scenario against STAGING.
 *
 *   node load/run.mjs <journey|endpoints> <smoke|load|stress|spike|soak> [extra k6 args]
 *   npm run load:smoke            (journey, 1 learner)
 *   npm run load:endpoints:smoke  (every endpoint once-a-second for 5s)
 *
 * Loads .env and hands it to k6 through the process environment, so credentials
 * never appear on the command line. Reports land in load/reports/ (git-ignored).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

const [scenario = 'journey', profile = 'smoke', ...extra] = process.argv.slice(2);
const script = path.join(root, 'load', 'scenarios', `${scenario}.ts`);
if (!existsSync(script)) {
  console.error(`Unknown scenario "${scenario}". Use: journey | endpoints`);
  process.exit(2);
}

// Heavy profiles hit shared staging hard — make the operator say so explicitly.
if (['stress', 'spike', 'soak'].includes(profile) && process.env.LOAD_CONFIRM !== '1') {
  console.error(
    `"${profile}" can degrade staging for everyone. Agree a window with the staging owners, then re-run with LOAD_CONFIRM=1.`,
  );
  process.exit(2);
}

/** k6 on PATH, or the default Windows MSI location (PATH may not be refreshed yet). */
function findK6() {
  const candidates = ['k6', 'C:\\Program Files\\k6\\k6.exe', process.env.K6_BIN].filter(Boolean);
  for (const c of candidates) {
    const r = spawnSync(c, ['version'], { stdio: 'ignore' });
    if (r.status === 0) return c;
  }
  console.error('k6 not found. Install it (winget install k6) or set K6_BIN to k6.exe.');
  process.exit(2);
}

mkdirSync(path.join(root, 'load', 'reports'), { recursive: true });
const k6 = findK6();
const r = spawnSync(k6, ['run', '--quiet', ...extra, script], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PROFILE: profile, K6_NO_USAGE_REPORT: 'true' },
});
process.exit(r.status ?? 1);
