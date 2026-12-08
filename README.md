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
| `FFC_LEADS_INTAKE_SECRET` | shared secret the website sends as `x-ffc-intake-secret` |

## API (all JSON, `src/app/api/v1`)
Staff routes need `Authorization: Bearer <token>`; no token means 401.
- `GET /api/v1/leads?status=&state=&accidentType=&language=`
- `POST /api/v1/leads` — website intake (`x-ffc-intake-secret` header) or a signed-in staff member. Accepts the website's `/api/lead` payload; requires `consent: true`.
- `GET /api/v1/leads/:id` — lead + notes + activity (records a `lead.viewed` audit event)
- `PATCH /api/v1/leads/:id` — `{ status?, note? }`
- Real sign-in: Better Auth at `/api/auth/*` (`POST /api/auth/sign-in/email`; the bearer plugin returns the token in the `set-auth-token` header). Public sign-up is off.

## Data
Drizzle schema in `src/db/`, SQL migrations in `drizzle/` (`npx drizzle-kit generate`, `npx drizzle-kit migrate`).
`src/lib/store.ts` is the repository interface; the in-memory store is swapped for a Drizzle one once a Neon URL exists.
`src/db/auth-schema.ts` was hand-written from Better Auth's documented tables: compare it with the Better Auth generator before the first migration runs.

## Mobile plan
1. **PWA now:** `src/app/manifest.ts`, viewport-fit=cover, safe-area padding, 44px touch targets. Add PNG icons (192/512 and a 180 apple-touch icon) before launch.
2. **Capacitor shell:** wraps the hosted web app (`server.url` in `capacitor.config`), same `/api/v1` calls and bearer token. Move the token from `localStorage` to Keychain/Keystore secure storage.
3. **Push:** "new lead" notifications via FCM/APNs through a Capacitor plugin; the server stores device tokens per user.
Hosting is not decided: it must run on Vercel but nothing is deployed.

## Status
Milestone 1 scaffold. Not yet done: Drizzle-backed store, staff-account admin script, rate limiting on intake, PNG icons.
