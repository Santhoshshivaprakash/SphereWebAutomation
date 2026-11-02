import { test, expect } from './lib/fixtures';
import { EP, SLA_MS } from './lib/endpoints';
import { UserRead, Envelope } from './lib/schemas';
import { expectOk, expectWithin } from './lib/sphereStagingClient';

test.describe('User profile API', () => {
  // ── Read ──────────────────────────────────────────────────────
  test('GET user/v2/read returns the logged-in user', async ({ api, userId, td }) => {
    const r = await api.get(EP.userRead(userId));
    const body = expectOk(r, UserRead);

    expect(body.result.response.id).toBe(userId);
    expect(body.result.response.channel).toBe(td.orgId);
    expect(body.result.response.profileDetails.profileReq).toBeTruthy();
    expectWithin(r, SLA_MS.default);
  });

  test('user read never exposes password / tempPassword values', async ({ api, userId }) => {
    const r = await api.get(EP.userRead(userId));
    const u = expectOk(r, UserRead).result.response as Record<string, unknown>;

    // Keys exist in the payload today (as null) – the VALUE must never be populated.
    expect(u.password ?? null, 'password leaked').toBeNull();
    expect(u.tempPassword ?? null, 'tempPassword leaked').toBeNull();
  });

  // ── Update (idempotent: writes back what it read) ─────────────
  test('updateUser accepts an unchanged profile round-trip', async ({ api, userId }) => {
    const before = expectOk(await api.get(EP.userRead(userId)), UserRead).result.response as any;

    const r = await api.post(EP.userUpdate, {
      request: {
        userId,
        firstName: before.firstName,
        lastName: before.lastName ?? '',
        // Same shape the portal's "edit personal details" submit sends (from the HAR).
        profileDetails: {
          profileReq: before.profileDetails.profileReq,
          preferences: before.profileDetails.preferences,
          userSource: before.profileDetails.userSource,
          profileLocation: 'sphere-web/personal-detail-edit-onSubmit',
        },
        tcStatus: before.tcStatus ?? 'true',
      },
    });
    const body = expectOk(r, Envelope);
    expect(body.result.response).toBe('SUCCESS');

    // Verify nothing drifted
    const after = expectOk(await api.get(EP.userRead(userId)), UserRead).result.response as any;
    expect(after.firstName).toBe(before.firstName);
    expect(after.lastName).toBe(before.lastName);
    expect(after.profileDetails.profileReq).toEqual(before.profileDetails.profileReq);
    expect(after.profileDetails.preferences).toEqual(before.profileDetails.preferences);
  });

  test('updateUser rejects a missing request body', async ({ api }) => {
    const r = await api.post(EP.userUpdate, {});
    expect(r.status, r.raw.slice(0, 200)).toBeGreaterThanOrEqual(400);
  });
});
