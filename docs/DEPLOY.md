# Leads app go-live runbook (Vercel + Neon)

For Carlos and ffc-main, in order. **Nothing is deployed yet.** The app holds claimant PII. Only ffc-main deploys, and
only when Carlos says "go". Names only in this file: never write a value here or in git.

## 0. Read before booking a date

Written for the combined database branch (`codera/db-golive`), with all its migrations.

**On with a database:** website intake; staff sign-in with two-step; the inbox and lead screens; deletion on request; firm
records, licenses and terms; sending a lead to a firm (license, duplicate-person and do-not-contact checks); the firm
portal (invite, sign-in, accept or decline, updates, team, messages, disputes, credits, pause); the lead fee ledger and
invoices (marked paid by hand, no card payments); firm alerts by email and follow-up reminders (sweeper); reports; health
checks; call tracking (once CallRail is connected).

**Off with a database:** auto-assignment, the signed-case fee, the payment webhook, coverage gaps, texts and push. The
chat and the phone console are **never on in a production build**, previews included.

**Blockers (do not take a real lead until each is done or Carlos has accepted it in writing):**
- [ ] The code has **never run against real Postgres**: a throwaway Neon project for the rehearsal below, the checks in
      section 8 and the screens in a browser.
- [ ] Security has reviewed every migration from 0009 up.
- [ ] Mailgun: the sending key set, and `send.faultfreeclaims.com` **verified** in Mailgun (section 2). Without both no firm
      is told about a lead.
- [ ] `docs/DELETION-PROCEDURE.md` is agreed.
- [ ] Counsel has approved the consent text, the privacy page, the firm terms and the retention periods.
- [ ] Sections 5 (first admin) and 8 (smoke test) have run on **staging** and passed there, BEFORE they run on production at
      launch. (Section 4's SQL and checks already ran for real on the `ffc-staging` Neon project on 2026-12-14: all `f`/0,
      11 triggers.)

**Rehearse first** (fake people only; PASS or FAIL per step): `node scripts/rehearse-deploy.mjs` runs sections 3, 4, 5
and 8 on an in-memory database. For Neon, set `FFC_LEADS_QA_DATABASE_URL` (owner role, direct URL, database name with
`qa` in it). **Rehearse on a SEPARATE throwaway branch (or project) and delete it afterwards**, never on the production
branch: roles are shared by a whole branch. The script refuses a database that is on the same host as
`FFC_LEADS_DATABASE_URL` when that is set. Keep its output with the go-live record.

## 1. Accounts
- [ ] **GitHub:** a new private repository for the leads app (it has no remote today). Add it the same way as the
      website: its own deploy key, its own `Host github-ffc-<name>` alias, its own `.env` block. Before the first push:
      `git log --all --name-only | grep -i env` shows no env file.
- [ ] **Vercel Pro** project linked to that repository (Pro: commercial use, and per-minute crons later). Production
      branch `main`. Set the function region near the Neon region.
- [ ] Vercel project **Node.js version: 26.x**. `engines` in `package.json` must allow it (`>=24 <27`): Vercel follows
      `engines` over the project setting.
- [ ] Turn on Vercel Deployment Protection for preview deployments.
- [ ] **Neon:** a production database that starts **empty**: its own project, or an empty database. Never a child branch
      of the development database (it would copy test data). Note the restore window the plan gives (see section 9).
- [ ] 2FA on the GitHub, Vercel and Neon accounts.

## 2. Environment variables
Set in Vercel for **Production only**. Preview deployments get no production database and no production secret.
Generate each secret separately with `openssl rand -base64 32`, straight into the Vercel field and the password manager.

| Name | Purpose | How to get it |
|---|---|---|
| `FFC_LEADS_DATABASE_URL` | the app's database connection | Neon **pooled** URL for the restricted role `ffc_app` (section 4) |
| `FFC_LEADS_AUTH_SECRET` | signs staff sessions; rotating it signs everyone out and breaks staff two-factor set-ups | generate |
| `FFC_LEADS_AUTH_URL` | the app's public https URL | the production domain |
| `FFC_LEADS_INTAKE_SECRET` | proves a lead comes from our website | generate; same value on the website |
| `FFC_IP_HASH_SALT` | **required.** The key for consent records and for the do-not-contact list (by number) | generate **once**. **Never rotate or lose it**: old records and stops stop matching |
| `CRON_SECRET` | protects the cron routes | generate |
| `FFC_LEADS_TRUSTED_ORIGINS` | optional extra origins (mobile shell, section 10) | leave unset for web only |

**Email from the app** (Mailgun, US region). `MAILGUN_API_KEY` (mark it Sensitive; a sending key for the domain is
enough) plus a sender address `…@send.faultfreeclaims.com`, a domain that must show as verified in Mailgun. Optional:
`MAILGUN_DOMAIN` (default `send.faultfreeclaims.com`), `MAILGUN_API_BASE` (only `https://api.eu.mailgun.net`, for an EU
domain). Any other value turns email off.

| Name | Sends | Without it |
|---|---|---|
| `FFC_ACCOUNT_EMAIL_FROM` | staff and firm invites, password resets, two-step and new-device notices | FFC admins get the link or temporary password on screen; **a firm owner cannot invite or reset anyone** |
| `FFC_FIRM_ALERT_FROM` | alerts to firms about new leads | no firm is told by email |
| `FFC_ALERT_LINK_SECRET` (generate) | signs the one-tap link in an alert | the link in an alert says it has expired |
| `FFC_APP_URL` | the app's public https address, used in that link | the link has no domain |

Account links are built from `FFC_LEADS_AUTH_URL`, which must be https.

Migrations only, on the trusted machine, **never in Vercel**: `FFC_LEADS_DATABASE_URL_UNPOOLED` (direct URL, owner role).

Do **not** set: `FFC_DEV_NO_AUTH`, `FFC_DEV_ORIGINS`, `FFC_SAMPLE_DATA`, `FFC_AI_MOCK`, `FFC_FIRM_SMS`,
`FFC_BILLING_WEBHOOK_SECRET`, `FFC_CALLRAIL_SIGNING_KEY` (not used at launch; the CallRail
key is added at hookup). Optional tuning, defaults are fine: `FFC_ROUTING_*`, `NEXT_PUBLIC_FFC_CALLBACK_MAX_WAIT_MIN`
`FFC_CHAT_RETENTION_DAYS` (days a chat transcript is kept, 1 to 365, default 30),
`FFC_CALL_NUMBER_DAYS` (days a caller's number and call notes are kept, default 90) and `FFC_CALL_RECORD_MONTHS` (months
a call record is kept, default 25).

**The build or start fails on purpose when:**
- `FFC_DEV_NO_AUTH` is set in production or on Vercel;
- `FFC_IP_HASH_SALT` is missing on a Vercel production build, or on any production build with a database.

**Fail closed without that key:** if it were missing while running, leads are still saved, but every number counts as
"do not contact", so **no lead can be sent to a firm**, no stop is added to the list and nothing can be erased.

**The app answers 503 on every API route when:** the database URL, `FFC_LEADS_AUTH_SECRET` or `FFC_LEADS_AUTH_URL` is
missing. Cron routes answer 401 without `CRON_SECRET`.

## 3. Migrations
- [ ] Before the first run, compare `src/db/auth-schema.ts` (hand written) with Better Auth's schema generator.
- [ ] Security reviews the SQL of **every** migration not yet reviewed for production, from 0009 up.
- [ ] **If production already has rows**, before migrating: (1) take a Neon restore point; (2) run this and require `0`,
      or the unique index `referrals_one_live` (0017) fails:
      `SELECT count(*) FROM (SELECT lead_id, attorney_id FROM referrals WHERE outcome NOT IN ('declined','expired','withdrawn') GROUP BY 1,2 HAVING count(*) > 1) d;`
- [ ] On the trusted machine, put `FFC_LEADS_DATABASE_URL_UNPOOLED` for **production** in a temporary env file outside
      the repository (not the workspace `.env`, which points at development), then:
```bash
node --env-file=<temp env file> node_modules/drizzle-kit/bin.cjs migrate
```
- [ ] Delete the temporary file. Never run `drizzle-kit push`.

A new database applies everything from 0000, in order, in that one command. Since 0009:

| No. | Adds |
|---|---|
| 0009-0012 | qualifier columns, spam flag, audit index, consent proofs (already on main) |
| 0013 | deletion on request |
| 0014 | two-step sign-in |
| 0015 | health checks |
| 0016 | firm licenses, onboarding and settings, chat, do-not-contact |
| 0017 | firm terms and acceptances |
| 0018-0020 | **hand-written locks:** terms insert-only, audit log insert-only, changed email is unverified |
| 0021-0022 | lead fee ledger, and its lock |
| 0023-0024 | invoices, and their lock |
| 0025 | firm portal: alerts and messages |
| 0026 | reports: ad spend, calls, tracking numbers |
| 0027 | follow-up reminders |
| 0028 | phone console |
| 0029 | lead routing and firm turns |

Run migrations **before** deploying the code that needs them; the new code does not work without them. These files were
generated for this merge: a database that applied an earlier build of them cannot be upgraded, so start from an empty one.
- [ ] After applying them to a database that is kept (production), tag the commit: `git tag db-applied-production`. The
      rebuild script then refuses to rewrite them. A tag exists only on the machine that made it, so whoever publishes
      also runs `git push origin db-applied-production`.

## 4. Database roles (the audit log is insert-only)
The consent seals are only tamper-evident if the app cannot change the audit table. **`ffc_app` must not own any table or trigger function:**
an owner can drop the insert-only triggers and grant itself the rights back. A separate owner role holds the **database,
the `public` schema and every table** (whoever owns the schema or the database can drop a table without owning it) and
runs the migrations, so it also owns every trigger function; the app runs as `ffc_app`, which gets only the grants below. Create the role **in SQL** (psql or the SQL editor), not in the Neon console: console-made roles join
`neon_superuser`, which can write everything. *Not yet run against Neon: check the result below.*
```sql
CREATE ROLE ffc_app LOGIN PASSWORD '<generated, from the password manager>';
GRANT USAGE ON SCHEMA public TO ffc_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ffc_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ffc_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ffc_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ffc_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, ffc_app;   -- the app never creates (and so never owns) a table
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events, firm_terms, terms_acceptances FROM ffc_app;
```
Check (every value in the first two queries must be `f`, the count `0`):
```sql
SELECT has_table_privilege('ffc_app','audit_events','UPDATE'), has_table_privilege('ffc_app','audit_events','DELETE'),
       has_table_privilege('ffc_app','audit_events','TRUNCATE');   -- repeat this row for every insert-only table
SELECT has_schema_privilege('ffc_app','public','CREATE'), pg_has_role('ffc_app','neon_superuser','member');
SELECT count(*) FROM pg_tables WHERE tableowner = 'ffc_app';
```
Ownership proof (all must be `0`; it also catches `ffc_app` being a *member* of an owning role):
```sql
SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')
   AND pg_has_role('ffc_app', tableowner, 'member');
SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prorettype = 'trigger'::regtype
   AND pg_has_role('ffc_app', proowner, 'member');   -- every trigger function: insert-only, email-verified, any later one
SELECT count(*) FROM pg_namespace WHERE nspname = 'public' AND pg_has_role('ffc_app', nspowner, 'member');
SELECT count(*) FROM pg_database WHERE datname = current_database() AND pg_has_role('ffc_app', datdba, 'member');
```
- [ ] Run **after** the migrations.
- [ ] Connect with the exact string put in `FFC_LEADS_DATABASE_URL` and run `SELECT current_user;` → `ffc_app`. The owner's
      string is only for migrations and never goes into Vercel.
- [ ] The role block above runs after the migrations, so run its `REVOKE` lines too (the guarded ones inside the migrations
      only act when `ffc_app` already exists). Repeat the first check row for `firm_terms` and `terms_acceptances`.
- [ ] All locks are in place: `SELECT tgrelid::regclass, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2;`
      → 11 rows (audit_events, firm_terms, terms_acceptances, charges, invoices: two each; `user`: one).
- [ ] `ffc_maintenance` is the only role the triggers let delete. Create it separately (`CREATE ROLE ffc_maintenance
      NOLOGIN;`), never grant it to `ffc_app`, never give the app its password. Nothing uses it until a purge is built.
- [ ] Insert-only tables: `audit_events`, `firm_terms`, `terms_acceptances`. `charges` and `invoices` are guarded by
      triggers (only their status fields may move). The default privileges above grant UPDATE and DELETE on every new
      table, so **a later insert-only table carries its own guarded `REVOKE` and a trigger** in its migration.

**Do-not-contact backfill** (once, **after the role above exists** and before the new code takes requests): the app reads
stops only from the `do_not_contact` table, and this copies earlier stops into it from the audit log. In a temporary env
file put `FFC_LEADS_DATABASE_URL` (the `ffc_app` string) and the **same** `FFC_IP_HASH_SALT` as the app, then:
```bash
node --env-file=<temp env file> node_modules/tsx/dist/cli.mjs scripts/backfill-dnc.cts
```
It prints counts only, adds nothing already listed, and is safe to run again (on an empty database it reports 0). Without
the key it writes nothing. Delete the file.

## 5. First admin
Sign-up is off. Once, from the trusted machine, with `FFC_LEADS_DATABASE_URL` for production in a temporary env file:
```bash
STAFF_ROLE=admin STAFF_EMAIL=<email> STAFF_NAME="<name>" \
  node --env-file=<temp env file> node_modules/tsx/dist/cli.mjs scripts/create-staff.cts   # prompts for a hidden password
```
Delete the file. Add the others on the **Staff** screen (one-time password, shown once).

**Two-factor (required for everyone):** at first sign-in each person changes the
password, then sets up an authenticator app on `/account/two-factor` and stores the backup codes in the password
manager. The first admin does this immediately. Add a second admin early: another admin can reset a lost authenticator.

## 6. Crons
There is no `vercel.json` yet. Add this one in a reviewed commit before launch:
```json
{ "crons": [{ "path": "/api/v1/cron/retention", "schedule": "17 6 * * *" }] }
```
Vercel sends `Authorization: Bearer $CRON_SECRET` by itself when the variable is set.
- **Health checks (`/api/v1/cron/ops`, every minute, needs Pro):** add `{ "path": "/api/v1/cron/ops", "schedule": "* * * * *" }`.
  On a plan with daily crons only, set `FFC_CRON_DAILY_ONLY=1`: health then warns instead of failing. Alerts are emailed only when `MAILGUN_API_KEY`, `FFC_OPS_ALERT_EMAIL` and
  `FFC_OPS_ALERT_FROM` are set; otherwise they are only listed on `/ops`.
- **Outside monitor:** point an uptime service at `/api/v1/health` (503 = database down or a cron stopped). It is the only
  thing that notices if the whole app or all crons stop: nothing inside the app can.
- **Retention (daily):** removes ad click ids after 90 days, who called after 90 days (the call record after 25
  months), old chat transcripts and expired working rows.
- **Sweeper (`/api/v1/cron/sweep`, every minute, needs Pro):**
  `{ "path": "/api/v1/cron/sweep", "schedule": "* * * * *" }`. It reminds at 5 minutes, flags staff at 10, and posts the
  follow-up reminders (auto-assign is off with a database, so nothing is taken back). Safe to run
  twice. Firm emails go out only when `MAILGUN_API_KEY`, `FFC_FIRM_ALERT_FROM` (a verified sender), `FFC_ALERT_LINK_SECRET`
  (long, random) and an https `FFC_APP_URL` are all set; until then `/alerts` and `/ops` say firms are not being emailed.
  The 10-minute staff email goes to `FFC_OPS_ALERT_EMAIL`. Only members with a **verified** email address are written to.
  Every message asks Mailgun for no tracking; leave open and click tracking **off** for the domain too, so the one-tap
  link is never rewritten. No texts.

## 7. The website
**Check first, today:** the website's pushed `origin/main` (as last fetched) has an `/api/lead` that **logs the whole
submission** (name, phone, text) to the Vercel log and **saves it nowhere**. Confirm what is live; if it is this, anyone
who used the form is only in those logs, which expire.

**Also check:** local website `main` is 45 commits ahead of `origin/main`. A push publishes all of them.

**Stopgap while the leads app is not live:** `coderb/lead-email-hotfix` (from the live commit) emails each submission
instead (use `coderb/lead-email-mailgun`: `MAILGUN_API_KEY`, `FFC_LEAD_ALERT_EMAIL`, `FFC_LEAD_ALERT_FROM`). The branches below replace that email with
forwarding, so publish them only when the leads app works; they conflict with the hotfix in `route.ts` and
`GetStartedForm.tsx` (take theirs, delete `leadEmail.ts` and its test). Same setting names on both.

Order matters: a production website with these branches and **no** working intake URL answers every form with an error
("call us"). So the leads app goes live and passes section 8 steps 1-3 **first**.
1. In the website's Vercel project (Production):

| Name | Purpose |
|---|---|
| `FFC_LEADS_INTAKE_URL` | `https://<leads domain>/api/v1/leads` (must be https) |
| `FFC_LEADS_INTAKE_SECRET` | same value as in the leads app |
| `MAILGUN_API_KEY`, `FFC_LEAD_ALERT_EMAIL`, `FFC_LEAD_ALERT_FROM` | email when a lead could not be saved (name, phone, state, type). Without them such a lead is only a log line with no contact details |
| `FFC_IP_HASH_SALT` | optional on the website (rate limits); may differ from the app's |

   Leave `NEXT_PUBLIC_FFC_CHAT` unset.
2. Merge and publish in this order, each reviewed, each on Carlos's "go": `coderc/qualify-form` →
   `codera/spam-guard` → `coderb/consent-source` (each contains the one before).
3. `coderb/ai-chat` stays unmerged or flag off until the chat has a database and counsel approval.
4. The website's `CONSENT_VERSION` must exist in the leads app's `src/lib/consent.ts`; an unknown version is rejected.

## CallRail (when Carlos has the admin login; steps in `callrail.md`)
- Point CallRail at the app only after the migrations and `FFC_CALLRAIL_SIGNING_KEY` are in place: it never resends, so a
  refused call is lost.
- At hookup, make **one real test call** and see it appear on `/calls`.

## 8. Smoke test (fake person only: "TEST Smoke", a 555-01xx number, an address you control)
**Scripted go-live check** (needs `codera/smoke-passthrough` on the website; run it after the website is published):
1. Set `FFC_SMOKE_TOKEN` (random, 32+ characters) on the **leads app only**, then redeploy it.
2. From the leads repo, with the token in a temporary env file outside the repository (not typed on the command line):
   `FFC_SMOKE_SITE_URL=https://faultfreeclaims.com FFC_SMOKE_APP_URL=https://<leads app> node --env-file=<temp env file> scripts/smoke.mjs`
3. Expect **PASS on every step** and `RESULT: PASS`. It leaves one closed lead marked TEST. If the lead step fails, look
   in the fallback mailbox for "Smoke Test".
4. Once it passes, **remove `FFC_SMOKE_TOKEN` from Vercel, redeploy**, and delete the temporary file.

Then by hand:
1. `curl -s -o /dev/null -w '%{http_code}\n' https://<leads>/api/v1/leads` → **401** (503 = a variable is missing).
2. The same for `/api/v1/cron/retention` → **401**.
3. Sign in as the first admin: two-factor set-up is demanded before anything else, and the next sign-in asks for the
   code. A wrong password five times in a minute → **429**. Response headers include the CSP.
4. After the website is published: send the form (take more than 2 seconds). The thank-you shows; the lead appears once,
   with the right state and language, a consent record, and no spam flag.
5. Send step 2; the answers appear on the same lead.
6. Vercel logs of both projects: no name, phone or description anywhere.
7. Vercel → Crons → run retention once → `{"ok":true,...}`.
8. Delete the test lead with the in-app deletion (admin) and confirm its details are gone.

### Transactions on the real database (before the first real lead)
Tests use an in-memory Postgres. The transaction path (`withTxDb`, a WebSocket pool) has **never run against Neon**.
With the app deployed to a separate Neon test project, with fake data, QA checks:
1. **Erase** a lead: it succeeds, the details are gone, one `do_not_contact` row appears.
2. **Stop**: record "do not contact" on a lead; the row and the audit event both appear. Lift it; `lifted_at` is set.
3. **A firm write** (`firmRepo`, for example saving a license): saved with its audit row. If no screen calls it yet,
   run it from a script against the test branch.
4. No "connection" or "pool" errors in the logs after a burst of these.
5. **Two sends of the same lead at the same moment** (two firms) → exactly one referral; the other is
   refused. The locks have never run on Neon.
6. Sweeper: call `/api/v1/cron/sweep` twice at the same moment with one referral past 5 minutes → one reminder row.

## 9. Rollback
- **Code:** Vercel → Deployments → promote the last good one. This does not undo variables or migrations, and does not
  change the cron schedule; check both.
- **Migrations:** additive, so older code runs on the newer schema. Do not write down-migrations in a hurry.
- **Bad or lost data:** Neon restore to a point in time, within the plan's restore window (write it here: ______).
  Leads received after that point are lost, and **anything erased after it comes back**: repeat those deletions from the
  audit log of the damaged copy before using the restored one.
- **Website:** do **not** roll back to a deployment from before the intake branches: that form logs details and saves
  nothing. If intake is broken, fix forward or fix the variables; the form meanwhile tells people to call.
- **Leaked secret:** replace it (intake secret in both projects at once; auth secret signs everyone out). The hash salt
  is the exception: ask security before touching it.

## 10. Origins and the mobile shell
- Website intake is server-to-server: no CORS, and the website is **not** a trusted origin.
- The staff web app is same-origin with `FFC_LEADS_AUTH_URL`.
- Capacitor shell loading the hosted app: add `capacitor://localhost` (iOS) and `https://localhost` (Android) to
  `FFC_LEADS_TRUSTED_ORIGINS` only if sign-in rejects it. Bundled assets would also need CORS in `src/proxy.ts` (not
  built; explicit allowlist, never `*`). Move the token to Keychain/Keystore before a store build.
