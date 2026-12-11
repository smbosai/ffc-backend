# FaultFreeClaims Leads App

Staff lead inbox. Holds claimant PII: never log lead bodies, never commit `.env`.
Brief: `memory/coderc/leads-app-brief.md`. Built by ffc-coderc; ffc-main merges and publishes.

## Run
```bash
npm ci
npx next dev -H 0.0.0.0 -p 3220     # http://localhost:3220
npm run build && npm run lint
```
With no env vars the app runs on **fake in-memory sample data** with a dev-only login
(password `dev-password`, token `dev-token`). That stub is disabled when `NODE_ENV=production`
or whenever `FFC_LEADS_DATABASE_URL` is set (real auth only; tested in `tests/auth-mode.test.cts`).

## Env var names (values live only in `~/Projects/fault-free-claims/.env`)
| Name | Purpose |
|---|---|
| `FFC_LEADS_DATABASE_URL` | Neon Postgres, pooled (app) |
| `FFC_LEADS_DATABASE_URL_UNPOOLED` | Neon Postgres, direct (drizzle-kit migrations) |
| `FFC_LEADS_AUTH_SECRET` | Better Auth signing secret (32+ random bytes) |
| `FFC_LEADS_AUTH_URL` | this app's public URL (required in production; dev default http://localhost:3220; `BETTER_AUTH_URL` is a fallback) |
| `FFC_LEADS_TRUSTED_ORIGINS` | optional, comma-separated extra origins (e.g. the Capacitor shell) |
| `FFC_DEV_ORIGINS` | dev only, extra origins for the dev server (`.env.development.local`) |
| `FFC_LEADS_INTAKE_SECRET` | shared secret the website sends as `x-ffc-intake-secret` |

## API (all JSON, `src/app/api/v1`)
Staff routes need `Authorization: Bearer <token>`; no token means 401.
- `GET /api/v1/leads?status=&state=&accidentType=&language=`
- `POST /api/v1/leads` — website intake (`x-ffc-intake-secret` header) or a signed-in staff member. Accepts the website's `/api/lead` payload; requires `consent: true`.
- `GET /api/v1/leads/:id` — lead + notes + activity (records a `lead.viewed` audit event)
- `PATCH /api/v1/leads/:id` — `{ status?, note? }`
- `PATCH /api/v1/leads/:id` also takes the non-medical qualifier answers: `accidentType, accidentDate, state, city, injured, treatment, fault, represented` (already has a lawyer), `policeReport, language`. No diagnoses or records are stored.
- Attorney clients: `GET/POST /api/v1/attorneys`, `GET/PATCH /api/v1/attorneys/:id` (states required; empty cities/accident types = all; languages required).
- `GET /api/v1/leads/:id/matches` — active attorneys covering the lead. `GET/POST /api/v1/leads/:id/referrals` — "sent to attorney": records when, by whom, how, and a snapshot of exactly the fields shared (`description` is shared only if ticked); needs stored consent; moves the lead to `sent_to_attorney`. `PATCH /api/v1/referrals/:id` `{outcome}`: pending, accepted, declined, signed, no_response.
- Real sign-in: Better Auth at `/api/auth/*` (`POST /api/auth/sign-in/email`; the bearer plugin returns the token in the `set-auth-token` header). Public sign-up is off.

## Staff accounts, tests, dev server
- Create a staff user (prompts, hidden password; or `STAFF_EMAIL`/`STAFF_NAME`/`STAFF_PASSWORD`):
  `node --env-file=<temp env file for that database> node_modules/tsx/dist/cli.mjs scripts/create-staff.cts`
- Fake dev data: `scripts/seed-fake.cts` (skips if leads exist). Tests: `npm test` (dev-token gating, consent, intake validation).
  Types: `npm run typecheck` (writes the route types first, so it works on a fresh checkout).
- Dev server: `node scripts/dev.mjs -p 3220` runs on in-memory fake data with the dev login (password `dev-password`): no `.env`, no database.
  For a database, ask for it: `--db=qa` (uses `FFC_LEADS_QA_DATABASE_URL` only) or `FFC_DEV_DATABASE_URL=…` in the shell; the rest of the
  workspace `.env` is then read, never its database settings, and a production host is refused. `scripts/seed-fake.cts` takes the same two.
  The dev server listens on every network (for Tailscale): on one you do not trust set `FFC_DEV_HOST=127.0.0.1`, above all with `FFC_DEV_NO_AUTH=1`, which makes every visitor an admin.
  Never make a dev or QA database as a Neon branch of production: it gets its own host, so nothing here can catch it, and it holds real people's data.
  Email is always off in this dev server: the mail key, senders and alert addresses are blanked, even if your shell has them.
  Do not `source` the `.env` in bash (the URLs contain `&`).
- **Production fails closed:** with no `FFC_LEADS_DATABASE_URL` (or a database but no `FFC_LEADS_AUTH_SECRET`) every `/api/v1` route returns 503. The in-memory store and dev token exist only in dev with no database configured.

## Emails
Every email uses one layout (`src/lib/mail-layout.ts`); the words are in `src/lib/mail-templates.ts`. To look at all of them with
fake data, without sending anything: `node scripts/render-email-previews.mjs <folder>`.

## Roles
`admin` (manage attorney clients and staff) and `agent` (work leads, send referrals). Server-enforced; the role lives on the Better Auth user (`role`, default `agent`, never settable by a client). `GET /api/v1/me` returns the caller's role.
- New staff: `STAFF_ROLE=admin node --env-file=<temp env file> node_modules/tsx/dist/cli.mjs scripts/create-staff.cts` (default agent).
- Change a role: `node --env-file=<temp env file> node_modules/tsx/dist/cli.mjs scripts/set-role.cts <email> <admin|agent>`. The last admin cannot be demoted; every change is audited (`staff.role_changed`: who, whom, from, to). After migration 0004 everyone is an agent, so promote the first admin with this command.
- Dev stub tokens: `dev-token` acts as admin, `dev-agent-token` as agent (in-memory mode only).

## Staff management (admin only, needs the database)
`GET/POST /api/v1/staff`, `PATCH /api/v1/staff/:id` `{role?, active?}`, and a **Staff** screen. A new user gets a random one-time password shown once in the response (never logged or stored); deactivating revokes all sessions and keeps the row for audit; the last active admin cannot be demoted or deactivated; you cannot deactivate yourself. Audit: `staff.created / role_changed / deactivated / reactivated` (ids and roles only). TODO: a change-password screen for new users. See `docs/DEPLOY.md` for deployment.

## Passwords and sign-in
- New and reset users get a **one-time password** and `mustChangePassword` is set: every `/api/v1` route returns 403 `password_change_required` until they set their own (only `/me`, `POST /api/v1/me/password` and sign-out work). The UI redirects to `/account/password`.
- `POST /api/v1/me/password` `{currentPassword, newPassword}` (12-128 chars, must differ): signs out every session, returns a fresh `token` for this device. Better Auth's raw `/api/auth/change-password` is disabled so every change is audited (`staff.password_changed`). Admin reset: `POST /api/v1/staff/:id/reset-password` (new one-time password shown once, user signed out everywhere, `staff.password_reset`).
- Sign-in limits: Better Auth rate limit is explicitly on, stored in Postgres, 5/min per IP on `/sign-in/email` and 30/min per path overall; plus 10 attempts / 15 min per email (hashed) in `src/lib/signin-guard.ts`. Verified on a production build (`next start`): the 5th wrong password per minute returns 429.

## Consent
Intake sends `consentVersion` + `consent: true` + `lang`. The exact EN/ES text lives in `src/lib/consent.ts` (versions are append-only) and is copied into the lead with a server timestamp, IP and user agent. `consentText` in a request body is ignored.

## Data
Drizzle schema in `src/db/`, SQL migrations in `drizzle/` (`npx drizzle-kit generate`, `npx drizzle-kit migrate`).
`src/lib/store.ts` is the repository interface; the in-memory store is swapped for a Drizzle one once a Neon URL exists.
`src/db/auth-schema.ts` was hand-written from Better Auth's documented tables: compare it with the Better Auth generator before the first migration runs.

## Mobile plan
1. **PWA now:** `src/app/manifest.ts`, viewport-fit=cover, safe-area padding, 44px touch targets. Add PNG icons (192/512 and a 180 apple-touch icon) before launch.
2. **Capacitor shell:** wraps the hosted web app (`server.url` in `capacitor.config`), same `/api/v1` calls and bearer token. **TODO (before the store build):** the bearer token is in `localStorage` (`src/lib/client.ts`); move it to Keychain/Keystore secure storage (Capacitor plugin). Until then a strict CSP (`src/proxy.ts`) is the XSS mitigation.
3. **Push:** "new lead" notifications via FCM/APNs through a Capacitor plugin; the server stores device tokens per user.
Hosting is not decided: it must run on Vercel but nothing is deployed.

## Status
Milestone 1 scaffold. Not yet done: UI for attorneys/referrals, actually sending a referral (email/portal), admin role checks before any attorney-facing view, the AI qualifier itself, PNG icons.

## Dev only: login off
Put `FFC_DEV_NO_AUTH=1` in `.env.development.local` (gitignored) and start with `FFC_SAMPLE_DATA=1 node scripts/dev.mjs`. Every screen and API then acts as an admin, each request is audited as `dev-no-auth`, and a red "DEV MODE: login off" badge shows. It works only on sample data (never with a database); anyone who can reach the port is an admin. `next build` and `next start` refuse to run if the variable is set in production or on Vercel. Remove the line and restart to turn login back on.

## Settings for consent records and retention

- `FFC_IP_HASH_SALT`: REQUIRED in production: a deploy (Vercel production, or with a database) fails to build without it. If it is ever missing while running, leads are still saved, without the IP hash. Set once and never rotate it, or old consent records stop matching.
- `CRON_SECRET`, and schedule `/api/v1/cron/retention` daily: removes ad click ids older than 90 days.
- The database role the app uses should only INSERT into the audit table, so the consent seals stay tamper-evident.
