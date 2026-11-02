import { test as setup, request as pwRequest } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { SESSION_FILE, META_FILE } from './lib/sphereStagingClient';
import { apiLogin, whoAmI } from './lib/session';

/** Re-use a saved session for this long. API login is cheap, so this mostly avoids login noise in the logs. */
const SESSION_MAX_AGE_HOURS = Number(process.env.SPHERE_SESSION_HOURS ?? 6);

function sessionIsFresh(): boolean {
  if (!fs.existsSync(SESSION_FILE) || !fs.existsSync(META_FILE)) return false;
  const ageH = (Date.now() - fs.statSync(SESSION_FILE).mtimeMs) / 3_600_000;
  return ageH < SESSION_MAX_AGE_HOURS && !process.env.SPHERE_FORCE_LOGIN;
}

setup('log in to staging via API and save the session', async ({ baseURL }) => {
  if (sessionIsFresh()) {
    // Verify the saved cookie still works before trusting it.
    const ctx = await pwRequest.newContext({ baseURL, storageState: SESSION_FILE });
    const userId = await whoAmI(ctx, baseURL!);
    await ctx.dispose();
    if (userId) {
      setup.info().annotations.push({ type: 'session', description: 'Reused saved session' });
      return;
    }
  }

  const { ctx, userId, email } = await apiLogin(baseURL!);
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  await ctx.storageState({ path: SESSION_FILE });
  await ctx.dispose();
  fs.writeFileSync(META_FILE, JSON.stringify({ userId, email, capturedAt: new Date().toISOString() }, null, 2));
  setup.info().annotations.push({ type: 'session', description: `Logged in as ${userId}` });
});
