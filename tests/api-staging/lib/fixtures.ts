import { test as base, request as pwRequest } from '@playwright/test';
import { SphereApi, loadMeta, SESSION_FILE } from './sphereStagingClient';
import data from '../data/api-data.json';

type Fixtures = {
  /** Logged-in client (session cookie + headers). */
  api: SphereApi;
  /** Same headers, NO session cookie – for negative auth tests. */
  anonApi: SphereApi;
  userId: string;
  td: typeof data;
};

export const test = base.extend<Fixtures>({
  userId: async ({}, use) => use(loadMeta().userId),
  td: async ({}, use) => use(data),

  api: async ({ baseURL, userId }, use, testInfo) => {
    const ctx = await pwRequest.newContext({ baseURL, storageState: SESSION_FILE });
    await use(new SphereApi(ctx, userId, testInfo));
    await ctx.dispose();
  },

  anonApi: async ({ baseURL }, use, testInfo) => {
    const ctx = await pwRequest.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    await use(new SphereApi(ctx, null, testInfo));
    await ctx.dispose();
  },
});

export { expect } from '@playwright/test';
