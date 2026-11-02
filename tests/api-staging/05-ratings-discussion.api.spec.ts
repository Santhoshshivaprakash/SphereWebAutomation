import { test, expect } from './lib/fixtures';
import { EP, SLA_MS } from './lib/endpoints';
import { Envelope, RatingsSummary } from './lib/schemas';
import { expectOk, expectWithin } from './lib/sphereStagingClient';

test.describe('Ratings API', () => {
  test('ratings summary totals are internally consistent', async ({ api, td }) => {
    const r = await api.get(EP.ratingsSummary(td.course.courseId));
    const s = expectOk(r, RatingsSummary).result.response as any;

    const starSum = [1, 2, 3, 4, 5].reduce((a, n) => a + (s[`totalcount${n}stars`] ?? 0), 0);
    const weighted = [1, 2, 3, 4, 5].reduce((a, n) => a + n * (s[`totalcount${n}stars`] ?? 0), 0);

    expect(s.activityId).toBe(td.course.courseId);
    expect(starSum, 'sum of star buckets = total_number_of_ratings').toBe(s.total_number_of_ratings);
    // KNOWN ISSUE (staging, Nov 2026): weighted sum 286171 vs sum_of_total_ratings 286175 (Δ4).
    // Possibly fractional ratings bucketed by floor – raise with Tarento. Soft so the run continues.
    expect.soft(weighted, 'weighted star sum = sum_of_total_ratings').toBe(s.sum_of_total_ratings);
    expectWithin(r, SLA_MS.default);
  });

  test('ratings v2 read for own user responds OK', async ({ api, userId, td }) => {
    const r = await api.post(EP.ratingsRead, {
      request: { userId: [userId], activityId: td.course.courseId, activityType: 'Course' },
    });
    expectOk(r, Envelope);
  });
});

test.describe('Discussion forum API', () => {
  test('course content → forum category → category list chain works', async ({ api, td }) => {
    const forum = await api.post(EP.forumRead, { request: { identifier: [td.content.pdf], type: 'course' } });
    const f = expectOk(forum, Envelope);
    const cid = f.result?.[0]?.cid;
    expect(cid, 'content should be mapped to a forum category').toBeTruthy();

    const cats = await api.post(EP.categoryList, { request: { cids: [cid] } });
    const c = expectOk(cats, Envelope);
    expect(String(c.result[0].cid)).toBe(String(cid));
    expect(c.result[0].contextId).toBe(td.content.pdf);
    expectWithin(cats, SLA_MS.discussion);

    const tags = await api.post(EP.forumTags, { request: { cids: [cid] } });
    expectOk(tags, Envelope);
    expectWithin(tags, SLA_MS.discussion);
  });
});
