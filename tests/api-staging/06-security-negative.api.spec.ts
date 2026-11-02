import { test, expect } from './lib/fixtures';
import { EP } from './lib/endpoints';
import { expectRejected, loadMeta, sunbirdTimestamp, SphereApi, SESSION_FILE } from './lib/sphereStagingClient';

/**
 * Authorisation tests.
 *
 * Cross-user (IDOR) tests need a SECOND test account you own:
 *   SPHERE_OTHER_USER_ID=<uuid of test account #2>
 * They are skipped when that variable is not set.
 */
const OTHER = process.env.SPHERE_OTHER_USER_ID;

test.describe('Unauthenticated access is refused', () => {
  test('user read without session', async ({ anonApi, userId }) => {
    expectRejected(await anonApi.get(EP.userRead(userId)), 'user read without login');
  });

  test('enrolment list without session', async ({ anonApi, userId }) => {
    expectRejected(await anonApi.get(EP.enrolmentList(userId)), 'enrolment list without login');
  });

  test('progress update without session', async ({ anonApi, userId, td }) => {
    const r = await anonApi.patch(EP.progressUpdateV3, {
      request: {
        userId,
        contents: [
          {
            contentId: td.content.pdf,
            batchId: td.course.batchId,
            courseId: td.course.courseId,
            status: 2,
            lastAccessTime: sunbirdTimestamp(),
            completionPercentage: 100,
            progressdetails: {},
          },
        ],
      },
    });
    expectRejected(r, 'progress update without login');
  });

  test('profile update without session', async ({ anonApi, userId }) => {
    expectRejected(
      await anonApi.post(EP.userUpdate, { request: { userId, firstName: 'Hacked' } }),
      'profile update without login',
    );
  });

  test('anonymous "wid" header alone does not grant access', async ({ baseURL, userId, playwright }, testInfo) => {
    const ctx = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const spoof = new SphereApi(ctx, userId, testInfo); // sends wid=<real userId> but NO cookie
    expectRejected(await spoof.get(EP.userRead(userId)), 'wid header without session cookie');
    await ctx.dispose();
  });
});

test.describe('Cross-user access (IDOR)', () => {
  test.skip(!OTHER, 'Set SPHERE_OTHER_USER_ID to a second test account to run IDOR checks');
  test.beforeEach(() => {
    test.skip(OTHER === loadMeta().userId, 'SPHERE_OTHER_USER_ID is the logged-in user — use a DIFFERENT account');
  });

  test('cannot read another user\'s enrolments', async ({ api }) => {
    expectRejected(await api.get(EP.enrolmentList(OTHER!)), 'reading another user\'s enrolment list');
  });

  test('cannot read another user\'s course progress', async ({ api, td }) => {
    const { courseId, batchId } = td.course;
    expectRejected(
      await api.post(EP.progressRead(courseId), {
        request: { batchId, userId: OTHER, courseId, contentIds: [], fields: ['progressdetails'] },
      }),
      'reading another user\'s progress',
    );
  });

  test('cannot write progress for another user', async ({ api, td }) => {
    const r = await api.patch(EP.progressUpdateV3, {
      request: {
        userId: OTHER,
        contents: [
          {
            contentId: td.content.pdf,
            batchId: td.course.batchId,
            courseId: td.course.courseId,
            status: 2,
            lastAccessTime: sunbirdTimestamp(),
            completionPercentage: 100,
            progressdetails: { max_size: 1, current: ['1'], mimeType: 'application/pdf' },
          },
        ],
      },
    });
    expectRejected(r, 'writing progress for another user');
  });

  test('spoofed wid header does not switch identity', async ({ baseURL, playwright }, testInfo) => {
    const ctx = await playwright.request.newContext({ baseURL, storageState: SESSION_FILE });
    const spoof = new SphereApi(ctx, OTHER!, testInfo); // my cookie, other user's wid
    expectRejected(await spoof.get(EP.enrolmentList(OTHER!)), 'my session + other user wid header');
    await ctx.dispose();
  });
});
