import { SharedArray } from 'k6/data';

export interface Account {
  email: string;
  password: string;
}

/**
 * Test-account pool. One account per virtual user is the realistic setup — many
 * users sharing one account only measures contention on that account's records.
 *
 *   load/accounts.csv   (git-ignored)  header "email,password", one staging account per line
 *   fallback            SPHERE_STAGING_EMAIL/PASSWORD or STAGING_EMAIL/PASSWORD → a pool of 1
 */
export const ACCOUNTS: Account[] = new SharedArray('accounts', () => {
  let csv = '';
  try {
    csv = open('../accounts.csv');
  } catch {
    /* no pool file */
  }
  const rows = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !/^email\s*,/i.test(l))
    .map((l) => {
      const [email, ...rest] = l.split(',');
      return { email: email.trim(), password: rest.join(',').trim() };
    })
    .filter((a) => a.email && a.password);
  if (rows.length) return rows;

  const email = __ENV.SPHERE_STAGING_EMAIL || __ENV.STAGING_EMAIL;
  const password = __ENV.SPHERE_STAGING_PASSWORD || __ENV.STAGING_PASSWORD;
  return email && password ? [{ email, password }] : [];
});

/** The account for this virtual user (round-robin over the pool). */
export function accountFor(vu: number): Account {
  if (!ACCOUNTS.length) {
    throw new Error('No test accounts: add load/accounts.csv or STAGING_EMAIL/STAGING_PASSWORD to .env');
  }
  return ACCOUNTS[(vu - 1) % ACCOUNTS.length];
}

/**
 * Refuse multi-user runs on a pool that is too small, unless explicitly allowed.
 * Returns a warning string (or '') for the report.
 */
export function checkPool(maxVus: number): string {
  if (ACCOUNTS.length >= maxVus || maxVus <= 1) return '';
  const msg = `${maxVus} virtual users share ${ACCOUNTS.length} account(s) — results will include same-account contention.`;
  if (__ENV.ALLOW_SHARED_ACCOUNTS !== '1') {
    throw new Error(`${msg} Add more rows to load/accounts.csv, or set ALLOW_SHARED_ACCOUNTS=1 to run anyway.`);
  }
  return msg;
}
