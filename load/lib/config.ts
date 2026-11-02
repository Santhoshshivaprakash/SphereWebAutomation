/**
 * Load-test configuration — read from environment variables.
 * `node load/run.mjs` loads .env and passes everything through, so secrets never
 * appear on the k6 command line.
 */

const DEFAULT_STAGING_URL = 'https://portal-staging.aastrika.org';

/** Target origin. Production is always refused; anything that is not staging/localhost needs LOAD_ALLOW_HOST=1. */
export function baseUrl(): string {
  const raw = __ENV.SPHERE_STAGING_URL || __ENV.STAGING_URL || DEFAULT_STAGING_URL;
  const m = /^(https?:\/\/[^/?#]+)/i.exec(raw.trim());
  if (!m) throw new Error(`Invalid STAGING_URL "${raw}"`);
  const origin = m[1].toLowerCase();
  if (/^https?:\/\/(www\.)?sphere\.aastrika\.org$/.test(origin)) {
    throw new Error(`Load tests refuse to run against PRODUCTION (${origin}).`);
  }
  if (!/staging|localhost|127\.0\.0\.1/.test(origin) && __ENV.LOAD_ALLOW_HOST !== '1') {
    throw new Error(`${origin} does not look like staging. Set LOAD_ALLOW_HOST=1 if this is really a test environment.`);
  }
  return origin;
}

export const BASE_URL = baseUrl();
export const HOST = BASE_URL.replace(/^https?:\/\//, '');

const num = (name: string, def: number) => (__ENV[name] !== undefined && __ENV[name] !== '' ? Number(__ENV[name]) : def);

/** Tunables (all optional). */
export const CFG = {
  profile: (__ENV.PROFILE || 'smoke').toLowerCase(),
  /** Expected peak concurrent learners — every profile is shaped from this. */
  peakVus: num('PEAK_VUS', 50),
  /** Soak duration in hours. */
  soakHours: num('SOAK_HOURS', 2),
  /** Think-time multiplier (1 = realistic pauses, 0 = none). */
  think: num('THINK', 1),
  /** updateProgressv3 calls per learner session (HAR: 32 over a full course). */
  progressUpdates: num('PROGRESS_UPDATES', 8),
  /** Telemetry batches per step (HAR: ~70 per session). 0 disables telemetry. */
  telemetryPerStep: num('TELEMETRY_PER_STEP', 2),
  /** Share of sessions that also save the profile (writes back what it read). */
  profileUpdateRate: num('PROFILE_UPDATE_RATE', 0.05),
  /** Endpoint scenario: top request rate per endpoint, and seconds per endpoint. */
  maxRps: num('MAX_RPS', 20),
  loginMaxRps: num('LOGIN_MAX_RPS', 5),
  stepSeconds: num('STEP_SECONDS', 60),
  /** Comma list of endpoint names to isolate (default: all). */
  endpoints: (__ENV.ENDPOINTS || '').split(',').map((s) => s.trim()).filter(Boolean),
};

/** p(95) response-time budgets (ms) per endpoint tag — mirrors SLA_MS in the API suite. */
export const BUDGET_MS: Record<string, number> = {
  login: 3000,
  me: 2000,
  userRead: 2000,
  userUpdate: 2000,
  publicCourseSearch: 2000,
  playlistSearch: 2000,
  formRead: 2000,
  hierarchy: 2000,
  contentRead: 2000,
  enrolmentList: 2500,
  progressRead: 2000,
  progressUpdateV2: 2000,
  progressUpdateV3: 2000,
  quiz: 2000,
  ratingsSummary: 2000,
  ratingsRead: 2000,
  forumRead: 2000,
  categoryList: 5000,
  forumTags: 5000,
  discussionUser: 5000,
  telemetry: 2000,
  publicTelemetry: 2000,
};

/** Max error rate per endpoint, and overall. */
export const MAX_ERROR_RATE = num('MAX_ERROR_RATE', 0.01);

/** Thresholds for every endpoint tag. Submetrics with no samples simply don't apply. */
export function thresholds(): Record<string, string[]> {
  const t: Record<string, string[]> = {
    http_req_failed: [`rate<${MAX_ERROR_RATE}`],
    checks: [`rate>${1 - MAX_ERROR_RATE}`],
  };
  for (const [name, ms] of Object.entries(BUDGET_MS)) {
    t[`http_req_duration{name:${name}}`] = [`p(95)<${ms}`];
    t[`http_req_failed{name:${name}}`] = [`rate<${MAX_ERROR_RATE}`];
  }
  return t;
}

export const SUMMARY_TREND_STATS = ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)', 'count'];
