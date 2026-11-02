import { test, expect } from './lib/fixtures';
import { EP, SLA_MS } from './lib/endpoints';
import { LoginError, LoginSuccess } from './lib/schemas';
import { expectOk, expectRejected, expectWithin, loadMeta } from './lib/sphereStagingClient';
import { stagingCreds } from './lib/session';

/**
 * Login contract — POST /apis/public/v8/ssoLogin/login (password tab).
 * Captured from the staging login HAR (Nov 2026):
 *   success → 200 { status:"success", msg, token:{ access_token, refresh_token, expires_in:2592000, ... } }
 *   unknown email → 400 { status:"error", msg:"User doesn't exists please signup and try again" }
 *
 * Request bodies here carry a password, so failure messages only ever print the RESPONSE.
 */
const UNKNOWN_EMAIL = `no-such-user-${Date.now()}@yopmail.com`;
const login = (email: string, password: string) => ({ userEmail: email, typeOfLogin: 'password', userPassword: password });

test.describe('Login API', () => {
  test('valid credentials → success with tokens', async ({ anonApi }) => {
    const creds = stagingCreds();
    test.skip(!creds, 'Needs SPHERE_STAGING_EMAIL / SPHERE_STAGING_PASSWORD in .env');

    const r = await anonApi.post(EP.login, login(creds!.email, creds!.password));
    const body = expectOk(r, LoginSuccess);
    expect(body.token.token_type.toLowerCase()).toBe('bearer');
    expect(r.raw, 'response must not echo the password').not.toContain(creds!.password);
    expectWithin(r, SLA_MS.login);
  });

  test('unknown email is rejected', async ({ anonApi }) => {
    const r = await anonApi.post(EP.login, login(UNKNOWN_EMAIL, 'Wrong@12345'));
    expectRejected(r, 'login with an email that has no account');
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    expect(LoginError.safeParse(r.body).success, r.raw.slice(0, 200)).toBe(true);
  });

  test('wrong password is rejected', async ({ anonApi }) => {
    const creds = stagingCreds();
    test.skip(!creds, 'Needs SPHERE_STAGING_EMAIL in .env');
    // ONE attempt only — repeated failures could trip an account lockout.
    const r = await anonApi.post(EP.login, login(creds!.email, `${creds!.password}-wrong`));
    expectRejected(r, 'login with a wrong password');
    expect(r.status).toBeLessThan(500);
  });

  test('login does not reveal whether an account exists', async ({ anonApi }) => {
    const creds = stagingCreds();
    test.skip(!creds, 'Needs SPHERE_STAGING_EMAIL in .env');
    // Security finding candidate: the HAR shows a distinct "User doesn't exists" message for
    // unknown emails. If the wrong-password reply differs, anyone can test which emails have accounts.
    const unknown = await anonApi.post(EP.login, login(UNKNOWN_EMAIL, 'Wrong@12345'));
    const wrongPw = await anonApi.post(EP.login, login(creds!.email, `${creds!.password}-wrong`));
    expect(
      { status: wrongPw.status, msg: wrongPw.body?.msg },
      'unknown-email and wrong-password replies should be identical (user enumeration)',
    ).toEqual({ status: unknown.status, msg: unknown.body?.msg });
  });

  test('missing body → 4xx, not a server error', async ({ anonApi }) => {
    const r = await anonApi.post(EP.login, {});
    expectRejected(r, 'login with an empty body');
    expect(r.status).toBeLessThan(500);
  });

  test('session resolves to the same user via user/v2/read (no id)', async ({ api }) => {
    const r = await api.get(EP.me);
    expect(r.status, r.raw.slice(0, 200)).toBe(200);
    expect(r.body?.result?.response?.id).toBe(loadMeta().userId);
  });
});
