import { APIRequestContext, request as pwRequest } from '@playwright/test';
import { EP } from './endpoints';
import { sphereHeaders } from './sphereStagingClient';

/**
 * Staging test-account credentials. Read from .env — never hard-code them.
 *   SPHERE_STAGING_EMAIL / SPHERE_STAGING_PASSWORD   (preferred)
 *   STAGING_EMAIL / STAGING_PASSWORD                  (already used by the UI suite)
 */
export function stagingCreds(): { email: string; password: string } | null {
  const email = process.env.SPHERE_STAGING_EMAIL || process.env.STAGING_EMAIL || '';
  const password = process.env.SPHERE_STAGING_PASSWORD || process.env.STAGING_PASSWORD || '';
  return email && password ? { email, password } : null;
}

/** POST ssoLogin/login exactly as the portal's login page does (password tab). */
export async function postLogin(ctx: APIRequestContext, email: string, password: string) {
  return ctx.post(EP.login, {
    data: { userEmail: email, typeOfLogin: 'password', userPassword: password },
    headers: { 'Content-Type': 'application/json' },
    failOnStatusCode: false,
  });
}

/** Ask the server who the session belongs to. Returns the userId, or null if not logged in. */
export async function whoAmI(ctx: APIRequestContext, baseURL: string): Promise<string | null> {
  const r = await ctx.get(EP.me, { headers: sphereHeaders(baseURL), maxRedirects: 0, failOnStatusCode: false });
  if (r.status() !== 200) return null;
  try {
    const body = await r.json();
    return body?.responseCode === 'OK' ? body.result?.response?.id ?? null : null;
  } catch {
    return null; // HTML login page
  }
}

/**
 * Log in through the API (no browser, no OTP) and return a request context that
 * carries the session cookie, plus the userId the server resolves it to.
 *
 * Fallback: if the API login does not give a usable session, a connect.sid copied
 * from DevTools can be supplied as SPHERE_STAGING_COOKIE.
 */
export async function apiLogin(baseURL: string): Promise<{ ctx: APIRequestContext; userId: string; email: string }> {
  const creds = stagingCreds();
  const problems: string[] = [];

  if (creds) {
    const ctx = await pwRequest.newContext({ baseURL });
    const r = await postLogin(ctx, creds.email, creds.password);
    const text = await r.text();
    if (r.status() === 200 && text.includes('"status":"success"')) {
      const userId = await whoAmI(ctx, baseURL);
      if (userId) return { ctx, userId, email: creds.email };
      problems.push('ssoLogin/login succeeded but user/v2/read did not recognise the session (no cookie set?)');
    } else {
      // Never echo the request — it carries the password.
      problems.push(`ssoLogin/login → ${r.status()}: ${text.slice(0, 200)}`);
    }
    await ctx.dispose();
  } else {
    problems.push('no SPHERE_STAGING_EMAIL/PASSWORD (or STAGING_EMAIL/PASSWORD) in .env');
  }

  const cookie = process.env.SPHERE_STAGING_COOKIE;
  if (cookie) {
    const host = new URL(baseURL).hostname;
    const ctx = await pwRequest.newContext({
      baseURL,
      storageState: {
        cookies: [{ name: 'connect.sid', value: cookie, domain: host, path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }],
        origins: [],
      },
    });
    const userId = await whoAmI(ctx, baseURL);
    if (userId) return { ctx, userId, email: creds?.email ?? '(cookie)' };
    problems.push('SPHERE_STAGING_COOKIE is set but expired or invalid');
    await ctx.dispose();
  }

  throw new Error(`Could not log in to ${baseURL}:\n  - ${problems.join('\n  - ')}`);
}
