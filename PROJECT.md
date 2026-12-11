# FaultFreeClaims Leads App

Where every FaultFreeClaims lead lands. Web first (Next.js), then wrapped as an iOS and Android app.
Not public marketing — this holds claimant PII. Treat every field as sensitive.

Owner lane: ffc-coderc (builds in `memory/coderc/leads-worktree/`). ffc-main merges and publishes.
Design brief: `memory/coderc/leads-app-brief.md`.

## Production environment variables (names only; see docs/DEPLOY.md)
`FFC_LEADS_DATABASE_URL` (pooled) · `FFC_LEADS_DATABASE_URL_UNPOOLED` (migrations) · `FFC_LEADS_AUTH_SECRET` · `FFC_LEADS_AUTH_URL` (required in production) · `FFC_LEADS_INTAKE_SECRET` · optional `FFC_LEADS_TRUSTED_ORIGINS`.
Never in production: `FFC_DEV_ORIGINS`, `FFC_SAMPLE_DATA`, any `NEXT_PUBLIC_*` secret. The `AWS_*` names (Neon S3 storage) are for later uploads and unused today.
