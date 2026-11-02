/**
 * Per-endpoint isolation: each API on its own, one after another, with the request
 * rate climbing from 1/s to MAX_RPS. In the mixed journey a slow endpoint hides behind
 * the others; this shows where EACH one starts to slow down or fail.
 *
 *   node load/run.mjs endpoints <smoke|load>
 *   ENDPOINTS=categoryList,forumTags node load/run.mjs endpoints load
 */
import { CFG, SUMMARY_TREND_STATS, thresholds } from '../lib/config.ts';
import { ACCOUNTS, checkPool } from '../lib/accounts.ts';
import { api, ensureSession, login, S, TD } from '../lib/api.ts';
import { buildSummary } from '../lib/report.ts';

/** Every endpoint the portal uses. Order = run order. */
const HIT: Record<string, () => void> = {
  publicCourseSearch: () => api.publicCourseSearch(),
  publicTelemetry: () => api.publicTelemetry('public-home'),
  login: () => {
    const a = ACCOUNTS[(__VU - 1) % ACCOUNTS.length];
    login(a.email, a.password);
  },
  me: () => api.me(),
  userRead: () => api.userRead(),
  formRead: () => api.formRead(),
  playlistSearch: () => api.playlistSearch(),
  enrolmentList: () => api.enrolmentList(),
  hierarchy: () => api.hierarchy(),
  contentRead: () => api.contentRead(TD.content.pdf),
  progressRead: () => api.progressRead(),
  progressUpdateV2: () => api.progressUpdateV2(TD.content.video),
  progressUpdateV3: () => api.progressUpdateV3(TD.content.pdf, 100),
  quiz: () => {
    if (!S.quizUrls.length) api.hierarchy();
    if (S.quizUrls.length) api.quiz(S.quizUrls[__ITER % S.quizUrls.length]);
  },
  ratingsSummary: () => api.ratingsSummary(),
  ratingsRead: () => api.ratingsRead(),
  forumRead: () => api.forumRead(),
  categoryList: () => {
    if (!S.cid) api.forumRead();
    api.categoryList();
  },
  forumTags: () => {
    if (!S.cid) api.forumRead();
    api.forumTags();
  },
  discussionUser: () => api.discussionUser(),
  telemetry: () => api.telemetry('home'),
  userUpdate: () => api.userUpdate(),
};

const PUBLIC = new Set(['publicCourseSearch', 'publicTelemetry', 'login']);

const selected = CFG.endpoints.length ? CFG.endpoints : Object.keys(HIT);
for (const n of selected) if (!HIT[n]) throw new Error(`Unknown endpoint "${n}". Known: ${Object.keys(HIT).join(', ')}`);

const smoke = CFG.profile === 'smoke';
if (!smoke && CFG.profile !== 'load') throw new Error('endpoints scenario supports PROFILE=smoke or load');

const step = smoke ? 5 : CFG.stepSeconds;
const scenarios: Record<string, any> = {};
let maxVus = 1;
selected.forEach((name, i) => {
  const top = smoke ? 1 : name === 'login' ? CFG.loginMaxRps : CFG.maxRps;
  const vus = smoke ? 1 : Math.max(2, Math.ceil(top * 3)); // headroom for slow responses
  maxVus = Math.max(maxVus, vus);
  scenarios[name] = {
    executor: 'ramping-arrival-rate',
    exec: 'hit',
    env: { EP_NAME: name },
    startTime: `${i * (step + 5)}s`,
    startRate: 1,
    timeUnit: '1s',
    preAllocatedVUs: smoke ? 1 : Math.ceil(vus / 2),
    maxVUs: smoke ? 1 : vus,
    stages: [{ duration: `${step}s`, target: top }],
    gracefulStop: '5s',
  };
});

const NOTE = checkPool(maxVus);

export const options = {
  scenarios,
  thresholds: thresholds(),
  summaryTrendStats: SUMMARY_TREND_STATS,
  noCookiesReset: true,
};

export function hit() {
  const name = __ENV.EP_NAME;
  if (!PUBLIC.has(name)) ensureSession();
  HIT[name]();
}

export function handleSummary(data: any) {
  return buildSummary(data, 'endpoints', NOTE);
}
