import { test, expect } from './lib/fixtures';
import { EP, SLA_MS } from './lib/endpoints';
import { EnrolmentList, ProgressRead, Envelope } from './lib/schemas';
import { expectOk, expectWithin, sunbirdTimestamp } from './lib/sphereStagingClient';

/**
 * ⚠ These tests WRITE progress for the logged-in user on the Infection Prevention course.
 * Use a dedicated test account on staging only.
 */
test.describe('Enrolment & content progress API', () => {
  test('enrolment list includes the test course with a valid batch', async ({ api, userId, td }) => {
    const r = await api.get(EP.enrolmentList(userId));
    const { result } = expectOk(r, EnrolmentList);

    const c = result.courses.find((x) => x.courseId === td.course.courseId);
    test.skip(!c, `Precondition: test user must be enrolled in ${td.course.name}`);

    expect(c!.batchId).toBe(td.course.batchId);
    expect(c!.completionPercentage).toBeGreaterThanOrEqual(0);
    expectWithin(r, SLA_MS.enrolmentList);
  });

  test('every enrolment has consistent status vs completion %', async ({ api, userId }) => {
    const { result } = expectOk(await api.get(EP.enrolmentList(userId)), EnrolmentList);
    for (const c of result.courses) {
      if (c.status === 2) expect.soft(c.completionPercentage, `${c.courseId} completed but <100%`).toBe(100);
      if (c.completionPercentage === 100) expect.soft(c.status, `${c.courseId} 100% but not status 2`).toBe(2);
    }
  });

  test('completing a PDF via updateProgressv3 is reflected in progress read', async ({ api, userId, td }) => {
    const { courseId, batchId } = td.course;

    const upd = await api.patch(EP.progressUpdateV3, {
      request: {
        userId,
        contents: [
          {
            contentId: td.content.pdf,
            batchId,
            courseId,
            status: 2,
            lastAccessTime: sunbirdTimestamp(),
            progressdetails: { max_size: 1, current: ['1'], mimeType: 'application/pdf' },
            completionPercentage: 100,
          },
        ],
      },
    });
    const updBody = expectOk(upd, Envelope);
    expect(updBody.result[td.content.pdf]).toBe('SUCCESS');

    // Read back
    await expect
      .poll(
        async () => {
          const r = await api.post(EP.progressRead(courseId), {
            request: { batchId, userId, courseId, contentIds: [], fields: ['progressdetails'] },
          });
          const { result } = expectOk(r, ProgressRead);
          return result.contentList.find((c) => c.contentId === td.content.pdf)?.status;
        },
        { message: 'PDF content status should become 2 (completed)', timeout: 15_000 },
      )
      .toBe(2);
  });

  test('updateProgressv2 (start video) returns the full content state list', async ({ api, userId, td }) => {
    const { courseId, batchId } = td.course;
    const r = await api.patch(EP.progressUpdateV2, {
      request: {
        userId,
        contents: [
          {
            contentId: td.content.video,
            batchId,
            courseId,
            status: 1,
            lastAccessTime: sunbirdTimestamp(),
            progressdetails: {},
            completionPercentage: 0,
          },
        ],
      },
    });
    const { result } = expectOk(r, ProgressRead);
    const video = result.contentList.find((c) => c.contentId === td.content.video);
    expect(video, 'video should appear in state list').toBeTruthy();
    // Sunbird keeps the highest status – a completed video must not regress to 1
    expect(video!.status).toBeGreaterThanOrEqual(1);
  });

  test('completion % can never exceed 100', async ({ api, userId, td }) => {
    const { courseId, batchId } = td.course;
    const r = await api.patch(EP.progressUpdateV3, {
      request: {
        userId,
        contents: [
          {
            contentId: td.content.pdf,
            batchId,
            courseId,
            status: 2,
            lastAccessTime: sunbirdTimestamp(),
            progressdetails: { max_size: 1, current: ['1'], mimeType: 'application/pdf' },
            completionPercentage: 250,
          },
        ],
      },
    });
    // Either rejected, or accepted but clamped on read.
    if (r.status === 200) {
      const read = await api.post(EP.progressRead(courseId), {
        request: { batchId, userId, courseId, contentIds: [], fields: ['progressdetails'] },
      });
      const pdf = expectOk(read, ProgressRead).result.contentList.find((c) => c.contentId === td.content.pdf);
      expect(pdf!.completionPercentage).toBeLessThanOrEqual(100);
    } else {
      expect(r.status).toBe(400);
    }
  });

  test('malformed progress payload → 400', async ({ api }) => {
    const r = await api.patch(EP.progressUpdateV3, { request: { contents: 'not-an-array' } });
    expect(r.status, r.raw.slice(0, 200)).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });
});
