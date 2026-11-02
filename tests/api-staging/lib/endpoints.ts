/**
 * Sphere (Sunbird-based) API endpoint catalogue — STAGING portal.
 * Captured from portal-staging.aastrika.org HARs (Nov 2026):
 *   - Infection Prevention course flow (profile, content, progress, quiz, ratings, forum)
 *   - password login → home page
 *
 * Auth model: POST ssoLogin/login sets the session cookie; every later call sends
 * custom headers (hostPath, locale, org, rootOrg, wid=<userId>). No Authorization header.
 */
export const EP = {
  // ── Auth ─────────────────────────────────────────────────────
  login: '/apis/public/v8/ssoLogin/login',
  /** No userId — the server resolves the user from the session cookie. */
  me: '/apis/proxies/v8/api/user/v2/read',

  // ── User / profile ───────────────────────────────────────────
  userRead: (userId: string) => `/apis/proxies/v8/api/user/v2/read/${userId}`,
  userUpdate: '/apis/protected/v8/user/profileDetails/v2/updateUser',

  // ── Catalogue / content ──────────────────────────────────────
  publicCourseSearch: '/apis/public/v8/publicSearch/getCourses',
  playlistSearch: '/apis/protected/v8/playlist/search',
  formRead: '/apis/v1/form/read',
  hierarchy: (courseId: string) =>
    `/apis/proxies/v8/action/content/v3/hierarchy/${courseId}?hierarchyType=detail`,
  contentRead: (contentId: string) => `/apis/proxies/v8/action/content/v3/read/${contentId}`,

  // ── Enrolment & progress ─────────────────────────────────────
  enrolmentList: (userId: string) =>
    `/apis/proxies/v8/learner/course/v1/user/enrollment/list/${userId}` +
    `?orgdetails=orgName,email&fields=contentType,name,identifier,trackable,leafNodesCount` +
    `&batchDetails=name,endDate,startDate,status,enrollmentType`,
  progressRead: (courseId: string) => `/apis/proxies/v8/read/content-progres/${courseId}`,
  progressUpdateV2: '/apis/protected/v8/updateProgressv2/update',
  progressUpdateV3: '/apis/protected/v8/updateProgressv3/update',

  // ── Assessment (public!) ─────────────────────────────────────
  /** Converts the hierarchy artifactUrl (S3) into the portal's public proxy path. */
  quizFromArtifactUrl: (artifactUrl: string) =>
    `/apis/public/v8/mobileApp/v1/assessment/content/${artifactUrl.split('/content/')[1]}`,

  // ── Ratings ──────────────────────────────────────────────────
  ratingsSummary: (courseId: string) => `/apis/protected/v8/ratings/summary?courseId=${courseId}`,
  ratingsRead: '/apis/protected/v8/ratings/v2/read',

  // ── Discussion forum (NodeBB) ────────────────────────────────
  forumRead: '/apis/proxies/v8/discussion/forum/v2/read',
  categoryList: '/apis/proxies/v8/discussion/category/list',
  forumTags: '/apis/proxies/v8/discussion/forum/tags',

  // ── Telemetry (not tested — fire-and-forget) ─────────────────
  telemetry: '/apis/protected/v8/user/telemetry',
  publicTelemetry: '/apis/public/v8/publicTelemetry',
} as const;

/** Response-time budgets (ms). Discussion endpoints measured 3.2–3.7s in the HAR. */
export const SLA_MS = {
  default: 2000,
  login: 3000,
  enrolmentList: 2500,
  discussion: 5000,
} as const;
