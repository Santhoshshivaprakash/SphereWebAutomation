import { defineConfig } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { stagingBaseUrl } from './tests/api-staging/lib/sphereStagingClient';

// Same .env as the main config (STAGING_URL / STAGING_EMAIL / STAGING_PASSWORD live there).
dotenv.config({ path: path.resolve(__dirname, '.env') });

/**
 * Staging API tests — built from portal-staging HARs (Nov 2026).
 *   npm run test:api-staging
 *
 * Kept OUT of playwright.config.ts on purpose: the main `api` project and the
 * report:* scripts run against PRODUCTION, while these specs log in to staging
 * and WRITE progress/profile data for the staging test account.
 */
export default defineConfig({
  testDir: './tests/api-staging',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [
    ['list'],
    ['./reporters/excel-reporter.ts'],
    ['./reporters/brand-html-reporter.ts'],
    ['html', { open: 'never', outputFolder: 'playwright-report/api-staging' }],
    ['./reporters/testcase-reporter.ts'], // test-case sheet (Suite | TC ID | Module | Description | Expected | Status) → test-reports/test-cases/
    ['./reporters/metrics-reporter.ts', { project: 'sphere' }], // one record per run → metrics/runs/ (workspace dashboard)
  ],
  use: {
    baseURL: stagingBaseUrl(),
    extraHTTPHeaders: { Accept: 'application/json, text/plain, */*' },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'api-staging-setup', testMatch: /auth\.setup\.ts/ },
    { name: 'api-staging', testMatch: /.*\.api\.spec\.ts/, dependencies: ['api-staging-setup'] },
  ],
});
