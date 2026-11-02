import http from 'k6/http';
import { check, fail } from 'k6';
import { BASE_URL, HOST } from './config.ts';
import { EP } from '../../tests/api-staging/lib/endpoints.ts';
import { accountFor } from './accounts.ts';

export { EP };

/** Course / content ids — the same file the staging API suite uses. */
export const TD = JSON.parse(open('../../tests/api-staging/data/api-data.json'));

/** Per-VU session state (each k6 VU has its own cookie jar, so one login per VU). */
export const S: {
  userId: string;
  userName: string;
  profile: any;
  quizUrls: string[];
  cid: string;
} = { userId: '', userName: '', profile: null, quizUrls: [], cid: '' };

function headers(json: boolean): Record<string, string> {
  return {
    Accept: 'application/json, text/plain, */*',
    hostPath: HOST,
    locale: 'en',
    org: 'aastar',
    rootOrg: 'aastar',
    ...(S.userId ? { wid: S.userId } : {}),
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

function parse(res: any): any {
  try {
    return res.json();
  } catch {
    return null;
  }
}

/**
 * One API call, tagged with the endpoint `name` so every endpoint gets its own
 * response-time / error-rate metrics and thresholds. Redirects are NOT followed:
 * a bounce to the login page must count as a failure, not a 200.
 */
export function call(name: string, method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, okFn?: (b: any) => boolean) {
  const res = http.request(method, `${BASE_URL}${path}`, body === undefined ? null : JSON.stringify(body), {
    headers: headers(body !== undefined),
    tags: { name },
    redirects: 0,
    timeout: '60s',
  });
  const b = parse(res);
  check(res, {
    [`${name}: 200`]: (r) => r.status === 200,
    [`${name}: valid body`]: () => (okFn ? !!b && okFn(b) : true),
  });
  return { res, body: b };
}

const sunbirdOk = (b: any) => b?.responseCode === 'OK';

/** Timestamp in the format the portal sends: "2026-11-02 11:35:15:841+0530" */
export function sunbirdTimestamp(d = new Date()): string {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${ist.getUTCFullYear()}-${p(ist.getUTCMonth() + 1)}-${p(ist.getUTCDate())} ` +
    `${p(ist.getUTCHours())}:${p(ist.getUTCMinutes())}:${p(ist.getUTCSeconds())}:${p(ist.getUTCMilliseconds(), 3)}+0530`
  );
}

// ── Auth ─────────────────────────────────────────────────────────

export function login(email: string, password: string) {
  return call('login', 'POST', EP.login, { userEmail: email, typeOfLogin: 'password', userPassword: password }, (b) => b.status === 'success');
}

/** Log this VU in once, then learn its userId / NodeBB userName / course quiz files. */
export function ensureSession() {
  if (S.userId) return;
  const acct = accountFor(__VU);
  const r = login(acct.email, acct.password);
  if (r.res.status !== 200) fail(`login failed for VU ${__VU}: ${r.res.status} ${String(r.res.body).slice(0, 120)}`);
  const me = call('me', 'GET', EP.me, undefined, sunbirdOk);
  S.userId = me.body?.result?.response?.id || '';
  if (!S.userId) fail(`VU ${__VU}: session not recognised by user/v2/read`);
  S.profile = me.body.result.response;
  S.userName = S.profile.userName || '';
}

// ── Endpoints (one function per API, all tagged) ─────────────────

export const api = {
  me: () => call('me', 'GET', EP.me, undefined, sunbirdOk),
  userRead: () => call('userRead', 'GET', EP.userRead(S.userId), undefined, sunbirdOk),
  userUpdate: () => {
    const before = api.userRead().body?.result?.response;
    if (!before) return null;
    return call('userUpdate', 'POST', EP.userUpdate, {
      request: {
        userId: S.userId,
        firstName: before.firstName,
        lastName: before.lastName ?? '',
        profileDetails: {
          profileReq: before.profileDetails?.profileReq,
          preferences: before.profileDetails?.preferences,
          userSource: before.profileDetails?.userSource,
          profileLocation: 'sphere-web/personal-detail-edit-onSubmit',
        },
        tcStatus: before.tcStatus ?? 'true',
      },
    }, sunbirdOk);
  },

  publicCourseSearch: () =>
    call('publicCourseSearch', 'POST', EP.publicCourseSearch, {
      request: { filters: { primaryCategory: ['Course'], contentType: ['Course'], identifier: [TD.course.courseId] } },
    }, sunbirdOk),
  formRead: () =>
    call('formRead', 'POST', EP.formRead, {
      request: { type: 'org_config', subtype: '*', action: 'get', component: 'web', framework: '*', rootOrgId: '*' },
    }, sunbirdOk),
  playlistSearch: () => call('playlistSearch', 'POST', EP.playlistSearch, { request: { filters: { orgId: TD.orgId } } }, sunbirdOk),
  enrolmentList: () => call('enrolmentList', 'GET', EP.enrolmentList(S.userId), undefined, sunbirdOk),

  hierarchy: () => {
    const r = call('hierarchy', 'GET', EP.hierarchy(TD.course.courseId), undefined, sunbirdOk);
    if (!S.quizUrls.length && r.body?.result?.content) {
      const walk = (n: any): any[] => [n, ...(n.children || []).flatMap(walk)];
      S.quizUrls = walk(r.body.result.content)
        .filter((n) => typeof n.artifactUrl === 'string' && n.artifactUrl.endsWith('quiz.json'))
        .map((n) => EP.quizFromArtifactUrl(n.artifactUrl));
    }
    return r;
  },
  contentRead: (id: string) => call('contentRead', 'GET', EP.contentRead(id), undefined, sunbirdOk),

  progressRead: () =>
    call('progressRead', 'POST', EP.progressRead(TD.course.courseId), {
      request: { batchId: TD.course.batchId, userId: S.userId, courseId: TD.course.courseId, contentIds: [], fields: ['progressdetails'] },
    }, sunbirdOk),
  progressUpdateV2: (contentId: string) =>
    call('progressUpdateV2', 'PATCH', EP.progressUpdateV2, {
      request: {
        userId: S.userId,
        contents: [{ contentId, batchId: TD.course.batchId, courseId: TD.course.courseId, status: 1, lastAccessTime: sunbirdTimestamp(), progressdetails: {}, completionPercentage: 0 }],
      },
    }, sunbirdOk),
  progressUpdateV3: (contentId: string, pct: number) =>
    call('progressUpdateV3', 'PATCH', EP.progressUpdateV3, {
      request: {
        userId: S.userId,
        contents: [{
          contentId, batchId: TD.course.batchId, courseId: TD.course.courseId,
          status: pct >= 100 ? 2 : 1,
          lastAccessTime: sunbirdTimestamp(),
          progressdetails: { max_size: 1, current: [pct >= 100 ? '1' : '0'], mimeType: 'application/pdf' },
          completionPercentage: pct,
        }],
      },
    }, sunbirdOk),

  quiz: (url: string) => call('quiz', 'GET', url, undefined, (b) => Array.isArray(b?.questions)),

  ratingsSummary: () => call('ratingsSummary', 'GET', EP.ratingsSummary(TD.course.courseId), undefined, sunbirdOk),
  ratingsRead: () =>
    call('ratingsRead', 'POST', EP.ratingsRead, {
      request: { userId: [S.userId], activityId: TD.course.courseId, activityType: 'Course' },
    }, sunbirdOk),

  forumRead: () => {
    const r = call('forumRead', 'POST', EP.forumRead, { request: { identifier: [TD.content.pdf], type: 'course' } }, sunbirdOk);
    const cid = r.body?.result?.[0]?.cid;
    if (cid) S.cid = String(cid);
    return r;
  },
  categoryList: () => call('categoryList', 'POST', EP.categoryList, { request: { cids: [S.cid] } }, sunbirdOk),
  forumTags: () => call('forumTags', 'POST', EP.forumTags, { request: { cids: [S.cid] } }, sunbirdOk),
  discussionUser: () =>
    call('discussionUser', 'GET', `/apis/proxies/v8/discussion/user/uid/${encodeURIComponent(S.userName)}`, undefined, (b) => !!b?.uid),

  telemetry: (pageid: string) => call('telemetry', 'POST', EP.telemetry, telemetryBody(pageid, true)),
  publicTelemetry: (pageid: string) => call('publicTelemetry', 'POST', EP.publicTelemetry, telemetryBody(pageid, false)),
};

/**
 * An IMPRESSION event shaped like the portal's (from the HAR), tagged "k6-load-test"
 * so the analytics team can filter synthetic traffic out.
 */
function telemetryBody(pageid: string, authed: boolean) {
  const now = Date.now();
  const did = `k6-${__VU}`;
  return {
    id: 'ekstep.telemetry',
    ver: '3.0',
    ets: now,
    events: [{
      eid: 'IMPRESSION',
      ets: now,
      ver: '3.0',
      mid: `IMPRESSION:k6-${__VU}-${__ITER}-${now}`,
      actor: { id: authed ? S.userId : 'anonymous', type: 'User' },
      context: {
        channel: TD.orgId,
        pdata: { id: 'web-ui', ver: '1.0.0', pid: 'sphere.aastrika.org' },
        env: 'k6-load-test',
        sid: `k6-${__VU}`,
        did,
        cdata: [{ id: 'k6-load-test', type: 'LoadTest' }],
        rollup: {},
      },
      object: {},
      tags: ['k6-load-test'],
      edata: { type: 'page-loaded', subtype: 'init', pageid, uri: pageid },
    }],
  };
}
