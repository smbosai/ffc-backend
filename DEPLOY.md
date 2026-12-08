# Deploying the leads app (Vercel + Neon). Nothing is deployed yet.

This holds claimant PII. Deploy only when Carlos says so; ffc-main does the deploy.

## 1. Environment variables (Vercel project, Production + Preview). Names only; values never go in git.
| Name | Purpose |
|---|---|
| `FFC_LEADS_DATABASE_URL` | Neon Postgres, **pooled** URL (the app). |
| `FFC_LEADS_DATABASE_URL_UNPOOLED` | Neon direct URL; used only for migrations (run from a trusted machine or CI, not by the app). |
| `FFC_LEADS_AUTH_SECRET` | Better Auth secret, 32+ random bytes. Rotating it signs everyone out. |
| `FFC_LEADS_AUTH_URL` | The app's public https URL (e.g. the Vercel production domain). **Required in production**; the API returns 503 without it. `BETTER_AUTH_URL` is accepted as a fallback. |
| `FFC_LEADS_INTAKE_SECRET` | Shared secret the website sends as `x-ffc-intake-secret`. |
| `FFC_LEADS_TRUSTED_ORIGINS` | Optional, comma-separated extra origins that may call the auth endpoints (see section 4). |
Do **not** set `FFC_DEV_ORIGINS`, `FFC_SAMPLE_DATA` or any `NEXT_PUBLIC_*` secret in production. If `FFC_LEADS_DATABASE_URL` is missing in production every `/api/v1` route returns 503 (there is no in-memory fallback, and the dev token and dev login do not exist).

## 2. Database migrations
From a trusted machine with the workspace `.env` (values for the **target** database):
```bash
node --env-file=<env file> node_modules/drizzle-kit/bin.cjs migrate
```
Migrations live in `drizzle/` and are applied in order. Run them **before** deploying code that needs them. Never run `drizzle-kit push`. Check a new migration's SQL in review before applying it to production.

## 3. First admin
Sign-up is disabled, so the first account comes from a script, run once from a trusted machine:
```bash
STAFF_ROLE=admin STAFF_EMAIL=<email> STAFF_NAME="<name>" \
  node --env-file=<env file> node_modules/tsx/dist/cli.mjs scripts/create-staff.cts   # prompts for the password (min 12 chars, hidden)
```
After that, admins add staff in the app (**Staff** screen: one-time password shown once) or with `scripts/set-role.cts <email> <admin|agent>`. Deactivating a user revokes their sessions; the last active admin cannot be demoted or deactivated.

## 4. Origins, CORS, trustedOrigins
- **Website intake** (`POST /api/v1/leads`) is server-to-server from the website's `/api/lead`: no browser, no CORS. It authenticates with `x-ffc-intake-secret` and should forward the claimant's address as `x-ffc-client-ip` and agent as `x-ffc-client-ua` (trusted only after the secret check). The website origin does **not** need to be a trusted origin.
- **Staff web app**: same origin as `FFC_LEADS_AUTH_URL`; no extra setup.
- **Capacitor shell** (plan: the shell loads the hosted app via `server.url`, so calls are same-origin): add the shell's origin(s) to `FFC_LEADS_TRUSTED_ORIGINS` if the auth endpoints reject it: `capacitor://localhost` (iOS) and `https://localhost` (Android, default). If the shell ever serves bundled assets instead, `/api/*` also needs CORS headers for those origins (not built; add in `src/proxy.ts` with an explicit allowlist, never `*`).
- Auth calls send `Authorization: Bearer <token>` (the `set-auth-token` response header from sign-in). The token currently lives in `localStorage`; move it to Keychain/Keystore in the shell before the store build.

## 5. Before the first real lead
- Security headers and CSP are set in `src/proxy.ts`; confirm them on the deployed URL.
- Confirm `GET /api/v1/leads` returns 401 without a token and 503 is never seen.
- Website `/api/lead` must send `consentVersion`, `lang` and the secret; unknown consent versions are rejected.
- Dev DB data is fake. Use a **separate** Neon branch/database for production, never the dev one.
