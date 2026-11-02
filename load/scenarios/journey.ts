/**
 * Realistic mixed load: every virtual user is a learner running the HAR journey,
 * so all endpoints are hit in real-world proportions.
 *
 *   node load/run.mjs journey <smoke|load|stress|spike|soak>
 */
import { CFG, SUMMARY_TREND_STATS, thresholds } from '../lib/config.ts';
import { checkPool } from '../lib/accounts.ts';
import { learnerSession } from '../lib/journey.ts';
import { buildSummary } from '../lib/report.ts';

const P = Math.max(1, CFG.peakVus);
const r = (f: number) => Math.max(1, Math.round(P * f));

const PROFILES: Record<string, any> = {
  // 1 learner, 1 session — do the scripts and every endpoint work?
  smoke: { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '10m' },
  // Normal peak: ramp to PEAK_VUS, hold, ramp down.
  load: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [{ duration: '5m', target: P }, { duration: '20m', target: P }, { duration: '2m', target: 0 }],
    gracefulRampDown: '1m',
  },
  // Keep adding users past peak until something breaks.
  stress: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '3m', target: r(0.5) }, { duration: '5m', target: r(0.5) },
      { duration: '3m', target: P }, { duration: '5m', target: P },
      { duration: '3m', target: r(1.5) }, { duration: '5m', target: r(1.5) },
      { duration: '3m', target: r(2) }, { duration: '5m', target: r(2) },
      { duration: '3m', target: r(3) }, { duration: '5m', target: r(3) },
      { duration: '3m', target: 0 },
    ],
    gracefulRampDown: '1m',
  },
  // Everyone arrives at once (cohort launch / 10 am class).
  spike: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [{ duration: '30s', target: r(2) }, { duration: '3m', target: r(2) }, { duration: '1m', target: 0 }],
    gracefulRampDown: '30s',
  },
  // Moderate load for hours — leaks, session build-up, slow drift.
  soak: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [{ duration: '5m', target: r(0.6) }, { duration: `${CFG.soakHours * 60}m`, target: r(0.6) }, { duration: '3m', target: 0 }],
    gracefulRampDown: '1m',
  },
};

const profile = PROFILES[CFG.profile];
if (!profile) throw new Error(`Unknown PROFILE "${CFG.profile}". Use: ${Object.keys(PROFILES).join(', ')}`);

const maxVus = profile.vus ?? Math.max(...profile.stages.map((s: any) => s.target));
const NOTE = checkPool(maxVus);

export const options = {
  scenarios: { learners: profile },
  thresholds: thresholds(),
  summaryTrendStats: SUMMARY_TREND_STATS,
  // Each VU keeps its own cookie jar (= its own login session) across iterations.
  noCookiesReset: true,
};

export default function () {
  learnerSession();
}

export function handleSummary(data: any) {
  return buildSummary(data, 'journey', NOTE);
}
