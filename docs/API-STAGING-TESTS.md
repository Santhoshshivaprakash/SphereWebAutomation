# Staging API tests (`tests/api-staging/`)

> Added 2026-11-02. Built from two `portal-staging.aastrika.org` HARs: the Infection
> Prevention course flow, and a password login → home page.

Separate from Layer 2 (`tests/api/`, `docs/LAYER2-API-TESTING.md`). That suite runs against
**production** through the main config. This one runs against **staging only**, has its own
config, and **writes** profile/progress data for the staging test account.

## Run

```bash
npm run test:api-staging          # all (logs in via API first)
npm run test:api-staging:list     # list only
npx playwright test -c playwright.api-staging.config.ts 07-login
```

## Setup

`.env` (already present for the UI suite):

| Variable | Purpose |
|---|---|
| `STAGING_URL` / `SPHERE_STAGING_URL` | Origin (default `https://portal-staging.aastrika.org`). Production is refused. |
| `STAGING_EMAIL` / `STAGING_PASSWORD` (or `SPHERE_STAGING_*`) | Test account for API login |
| `SPHERE_OTHER_USER_ID` | A **second** account's userId → enables the 4 cross-user (IDOR) checks |
| `SPHERE_STAGING_COOKIE` | Optional fallback: a `connect.sid` from DevTools if API login ever breaks |
| `SPHERE_SESSION_HOURS` / `SPHERE_FORCE_LOGIN=1` | Session reuse window / force a fresh login |

The session is saved to `.auth/sphere-staging-*.json` (git-ignored).

## How login works

`POST /apis/public/v8/ssoLogin/login` `{ userEmail, typeOfLogin: "password", userPassword }`
sets the session cookie. No browser, no OTP. `auth.setup.ts` then calls
`GET /apis/proxies/v8/api/user/v2/read` (no id) to learn the userId.
Every call sends `hostPath`, `locale`, `org`, `rootOrg`, `wid: <userId>` (added by `SphereApi`).

## Files

```
playwright.api-staging.config.ts   own config; Chrome project in playwright.config.ts ignores this folder
tests/api-staging/
  auth.setup.ts                    API login → .auth/
  lib/endpoints.ts                 endpoint catalogue + response-time budgets
  lib/schemas.ts                   zod response schemas
  lib/sphereStagingClient.ts       SphereApi client, expectOk / expectRejected / expectWithin
  lib/session.ts                   ssoLogin, whoAmI, cookie fallback
  lib/fixtures.ts                  api / anonApi / userId / td fixtures
  data/api-data.json               course + content ids (Infection Prevention)
  01-user-profile … 07-login .api.spec.ts
```

| Spec | Covers | Writes? |
|---|---|---|
| 01 user profile | read, no password leak, update round-trip, bad body | yes (writes back what it read) |
| 02 course content | public search, form config, playlists, hierarchy, content read, unknown id | no |
| 03 enrolment/progress | enrolment list, status vs %, progress v2/v3, >100%, bad payload | **yes** |
| 04 assessment | quiz JSON shape, graded quizzes hide answers | no |
| 05 ratings/discussion | ratings totals, ratings read, forum chain + latency | no |
| 06 security | unauthenticated refused; IDOR (needs `SPHERE_OTHER_USER_ID`) | probes only |
| 07 login | success/tokens, unknown email, wrong password, enumeration, empty body | no |

## Verified 2026-11-02 (live, staging)

Read-only subset: **25 passed, 2 failed, 1 skipped**. Write tests (01 update, 03 progress,
06 unauthenticated writes) and IDOR were not run.

Failures are product findings, not test bugs:
1. **User enumeration on login.** Unknown email → *"User doesn't exists please signup and try again"*;
   wrong password → *"Authentication failed ! Please check credentials and try again."* Both 400.
2. **Ratings summary mismatch.** Weighted star sum 286,171 vs `sum_of_total_ratings` 286,175 (soft assertion).

Skipped: the `.env` staging account is not enrolled in Infection Prevention. Enrol it (or set
another account) before running 03 — its progress writes assume enrolment.

## Not covered yet (capture next)

Course enrol, assessment submit, certificate download, rating submit, discussion post/reply,
filtered search, telemetry, `discussion/user`.
