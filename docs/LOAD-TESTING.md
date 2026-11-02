# Load testing (k6) — `load/`

> Added 2026-11-02. **Staging only.** Reuses the staging API suite's endpoint list
> (`tests/api-staging/lib/endpoints.ts`), test data and API login.

## Quick start

```bash
npm run load:smoke              # 1 learner, 1 full session — all 22 endpoints
npm run load:endpoints:smoke    # every endpoint on its own, 1 req/s for 5 s each
```

Report: `load/reports/latest.html` (Tarento-branded), plus a timestamped `.html` and the raw
k6 `.json` per run. A per-endpoint table also prints in the terminal.

Needs k6 (`winget install k6`). The runner finds it on PATH or at `C:\Program Files\k6\k6.exe`
(or set `K6_BIN`).

## Two scenarios

| Scenario | What each virtual user does | Use it for |
|---|---|---|
| `journey` | A whole learner session from the HAR: public home → login → home → open course → learn (progress writes) → quiz → forum, with telemetry throughout. Every endpoint is called in real-world proportions. | Can staging take N real learners? |
| `endpoints` | One endpoint at a time, request rate climbing from 1/s to `MAX_RPS` over `STEP_SECONDS`. | Which endpoint breaks first, and at what rate? |

Endpoints covered (22): login, user/v2/read (with and without id), updateUser, publicSearch,
form/read, playlist/search, enrolment list, hierarchy, content read, content-progres,
updateProgressv2/v3, quiz JSON, ratings summary + v2 read, forum v2 read, category/list,
forum/tags, discussion/user, user telemetry, public telemetry.

## Profiles

| npm script | Profile | Shape (P = `PEAK_VUS`, default 50) |
|---|---|---|
| `load:smoke` | smoke | 1 user, 1 session |
| `load:journey` | load | 0 → P over 5 min, hold 20 min, down 2 min |
| `load:stress` | stress | 0.5P → P → 1.5P → 2P → 3P, 5 min at each step |
| `load:spike` | spike | 0 → 2P in 30 s, hold 3 min |
| `load:soak` | soak | 0.6P for `SOAK_HOURS` (default 2) |
| `load:endpoints` | load | each endpoint 1 → `MAX_RPS` (login → `LOGIN_MAX_RPS`) |

`stress`, `spike` and `soak` refuse to start without `LOAD_CONFIRM=1`. Agree a window with
the staging owners first.

```bash
PEAK_VUS=200 npm run load:journey
LOAD_CONFIRM=1 PEAK_VUS=200 npm run load:stress
ENDPOINTS=categoryList,forumTags,discussionUser MAX_RPS=50 npm run load:endpoints
```

## Settings (env or .env)

| Variable | Default | Meaning |
|---|---|---|
| `STAGING_URL` / `SPHERE_STAGING_URL` | portal-staging | Target. Production is always refused; non-staging hosts need `LOAD_ALLOW_HOST=1`. |
| `PEAK_VUS` | 50 | Expected peak concurrent learners |
| `THINK` | 1 | Think-time multiplier (0 = no pauses) |
| `PROGRESS_UPDATES` | 8 | updateProgressv3 calls per session (HAR: 32 over a full course) |
| `TELEMETRY_PER_STEP` | 2 | Telemetry batches per step (0 = off). HAR: ~70 per session. |
| `PROFILE_UPDATE_RATE` | 0.05 | Share of sessions that also save the profile |
| `MAX_RPS` / `LOGIN_MAX_RPS` / `STEP_SECONDS` | 20 / 5 / 60 | Endpoint scenario ramp |
| `MAX_ERROR_RATE` | 0.01 | Error-rate threshold, per endpoint and overall |
| `SOAK_HOURS` | 2 | Soak hold time |

## Accounts

Copy `load/accounts.example.csv` → `load/accounts.csv` (git-ignored), one staging test account
per line. Each virtual user logs in once with its own account and keeps the session.
Without the file, `STAGING_EMAIL`/`STAGING_PASSWORD` gives a pool of one. Any multi-user run
on a smaller pool than its user count refuses to start unless `ALLOW_SHARED_ACCOUNTS=1`,
because users sharing one account only measure contention on that account's records.

## Pass / fail

Per endpoint: p95 within budget (2 s; enrolment list 2.5 s; login 3 s; category/list,
forum/tags, discussion/user 5 s) and < 1% errors. Overall: < 1% errors, > 99% checks passed.
Redirects aren't followed, so a bounce to the login page counts as a failure. Budgets live in
`load/lib/config.ts` (`BUDGET_MS`).

## Side effects on staging

- Progress writes on Infection Prevention for each test account; profile saves write back
  what was read.
- Telemetry events carry `env: "k6-load-test"`, a `LoadTest` cdata entry and the tag
  `k6-load-test`, so analytics can filter them out.

## Files

```
load/run.mjs                 runner: loads .env, finds k6, guards heavy profiles
load/lib/config.ts           target + prod guard, tunables, per-endpoint budgets/thresholds
load/lib/accounts.ts         account pool (accounts.csv or .env)
load/lib/api.ts              one tagged function per endpoint, per-VU session
load/lib/journey.ts          the learner session
load/lib/report.ts           terminal table + branded HTML + JSON
load/scenarios/journey.ts    smoke/load/stress/spike/soak
load/scenarios/endpoints.ts  per-endpoint ramp
```

## Verified 2026-11-02 (staging)

- `load:smoke`: PASSED. 70 requests, 22/22 endpoints, 0% errors, overall p95 271 ms.
- `load:endpoints:smoke`: PASSED. 107 requests, 22/22 endpoints, 0% errors.
- Slowest even at 1 user: `discussion/user` ~1.4–1.6 s, `category/list` up to 0.8 s.
  Expect the discussion service to break first under load.
- No multi-user profile has been run yet.
