import { APIRequestContext, APIResponse, TestInfo, expect, test } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import type { ZodTypeAny, infer as ZInfer } from 'zod';

// Saved login state. /.auth/ is already git-ignored — these files hold a live session cookie.
export const SESSION_FILE = path.join(__dirname, '..', '..', '..', '.auth', 'sphere-staging-session.json');
export const META_FILE = path.join(__dirname, '..', '..', '..', '.auth', 'sphere-staging-meta.json');

export const DEFAULT_STAGING_URL = 'https://portal-staging.aastrika.org';

/**
 * The staging origin these tests run against.
 * SPHERE_STAGING_URL wins, then STAGING_URL (already in .env), then the default.
 * Refuses production: specs 01 and 03 WRITE profile/progress data.
 */
export function stagingBaseUrl(): string {
  const raw = process.env.SPHERE_STAGING_URL || process.env.STAGING_URL || DEFAULT_STAGING_URL;
  const origin = new URL(raw).origin;
  if (/^https?:\/\/(www\.)?sphere\.aastrika\.org$/i.test(origin)) {
    throw new Error(`api-staging refuses to run against production (${origin}). Point SPHERE_STAGING_URL at staging.`);
  }
  return origin;
}

export interface SessionMeta {
  userId: string;
  email: string;
  capturedAt: string;
}

export function loadMeta(): SessionMeta {
  if (!fs.existsSync(META_FILE)) {
    throw new Error(`Missing ${META_FILE}. Run the "api-staging-setup" project first (it logs in and captures the userId).`);
  }
  return JSON.parse(fs.readFileSync(META_FILE, 'utf-8'));
}

/** The custom headers the portal sends on every API call. */
export function sphereHeaders(baseURL: string, userId?: string | null): Record<string, string> {
  return {
    hostPath: new URL(baseURL).host,
    locale: 'en',
    org: 'aastar',
    rootOrg: 'aastar',
    ...(userId ? { wid: userId } : {}),
  };
}

export interface ApiResult<T = any> {
  res: APIResponse;
  status: number;
  ms: number;
  body: T;
  raw: string;
}

/**
 * Thin wrapper around Playwright's APIRequestContext that:
 *  - adds the Sphere/Sunbird custom headers
 *  - measures response time
 *  - records `METHOD path → status in Nms` as an `api` test annotation (shows in the reports)
 */
export class SphereApi {
  constructor(
    private readonly request: APIRequestContext,
    private readonly userId: string | null,
    private readonly testInfo: TestInfo,
  ) {}

  async call<T = any>(method: 'GET' | 'POST' | 'PATCH', url: string, data?: unknown): Promise<ApiResult<T>> {
    return test.step(`${method} ${url.split('?')[0]}`, async () => {
      const baseURL = this.testInfo.project.use.baseURL ?? stagingBaseUrl();
      const start = Date.now();
      const res = await this.request.fetch(url, {
        method,
        headers: {
          ...sphereHeaders(baseURL, this.userId),
          ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        data,
        failOnStatusCode: false,
        maxRedirects: 0, // an unauthenticated call redirecting to /login must NOT look like a pass
      });
      const ms = Date.now() - start;
      const raw = await res.text();
      let body: any = raw;
      try {
        body = JSON.parse(raw);
      } catch {
        /* non-JSON (HTML login page, plain text error) – keep raw */
      }
      this.testInfo.annotations.push({
        type: 'api',
        description: `${method} ${url.split('?')[0]} → ${res.status()} in ${ms}ms`,
      });
      return { res, status: res.status(), ms, body, raw };
    });
  }

  get<T = any>(url: string) {
    return this.call<T>('GET', url);
  }
  post<T = any>(url: string, data: unknown) {
    return this.call<T>('POST', url, data);
  }
  patch<T = any>(url: string, data: unknown) {
    return this.call<T>('PATCH', url, data);
  }
}

// ── Assertion helpers ────────────────────────────────────────────

/** 200 + body matches the zod schema. Returns the typed body. */
export function expectOk<S extends ZodTypeAny>(r: ApiResult, schema: S): ZInfer<S> {
  expect(r.status, `HTTP status. Body: ${r.raw.slice(0, 300)}`).toBe(200);
  const parsed = schema.safeParse(r.body);
  if (!parsed.success) {
    throw new Error(
      `Schema mismatch:\n${parsed.error.issues
        .slice(0, 10)
        .map((i) => `  • ${i.path.join('.')}: ${i.message}`)
        .join('\n')}`,
    );
  }
  return parsed.data;
}

/** The server must refuse: 4xx/5xx, a redirect to login, or a non-OK Sunbird envelope. */
export function expectRejected(r: ApiResult, why: string) {
  const okEnvelope =
    r.status === 200 &&
    typeof r.body === 'object' &&
    r.body !== null &&
    (['OK', 'SUCCESS'].includes(r.body.responseCode) || r.body.status === 'success');
  expect(okEnvelope, `${why} — expected rejection but got ${r.status}: ${r.raw.slice(0, 300)}`).toBe(false);
}

export function expectWithin(r: ApiResult, budgetMs: number) {
  expect.soft(r.ms, `response time budget ${budgetMs}ms`).toBeLessThanOrEqual(budgetMs);
}

/** Timestamp in the format the portal sends: "2026-11-02 11:35:15:841+0530" */
export function sunbirdTimestamp(d = new Date()): string {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${ist.getUTCFullYear()}-${p(ist.getUTCMonth() + 1)}-${p(ist.getUTCDate())} ` +
    `${p(ist.getUTCHours())}:${p(ist.getUTCMinutes())}:${p(ist.getUTCSeconds())}:${p(ist.getUTCMilliseconds(), 3)}+0530`
  );
}
