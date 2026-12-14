# Optional Vercel and Neon adapter

Local evaluation only. No hosted build, linked project, live database test or production release has been performed. [Compose](OPERATIONS.md) remains the self-hosted path. Agreement files and evidence stay in PostgreSQL. There is no external object store adapter in this profile.

## Operator configuration

- Use the repository root, Vite, Node 22.x and Fluid compute. [vercel.json](../vercel.json) builds the static site into `dist/web`. [Rewrites and function packaging](https://vercel.com/docs/project-configuration/vercel-json) send API requests, health and embedded signing to one Node function. Set [NODEJS_HELPERS=0](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration) at build time so Express handles request parsing.
- Keep variables server-side. Set `APP_URL` to the exact HTTPS origin without a trailing slash. Generate independent random 32-byte hex strings for `SECRET`, `ENCRYPTION_KEYS`, `EVIDENCE_SEED`, `SETUP_KEY` and `CRON_SECRET`. [Preserve keys and historical pins](KEYS.md) separately. Remove SETUP_KEY after onboarding. Follow the operations guide for mail and callbacks. Never package a signing key. File-based PKCS#12 sealing needs a separate secure mount and is outside this profile.
- Start with an empty, isolated Neon Postgres 17 database near the function. Use a dedicated database role with ownership of the application schema. Use its direct connection URL with verified TLS as `DATABASE_URL` for limited concurrency. Each cold instance runs transactional schema initialization under an advisory lock. The existing pg pool sets startup timeouts and can open 15 connections per instance. Budget for all concurrent instances plus administration. Use direct connections for dumps, restores and migrations. [Neon's transaction pooler](https://neon.com/docs/connect/connection-pooling) is preferable for bursty traffic. Validate startup parameters, schema handling and connection release before switching to a pooled URL. Large-scale operation remains unverified.
- Keep previews on independent empty databases with separate keys and delivery disabled. A cold start checks the schema fingerprint and can change the connected schema when scripts differ. Preserve backups before schema changes. Rolling back application code does not roll back data.

## Scheduling and limits

[Minute scheduling](https://vercel.com/docs/cron-jobs/usage-and-pricing) requires a compatible plan. Hobby rejects this schedule at deployment. For a compatible alternative remove the crons entry and use a trusted external scheduler to GET `/api/cron` every minute with an Authorization bearer header. Keep the token out of URLs. [Vercel Cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs) sends CRON_SECRET automatically in production. Rotate by redeploying. Tokens under 32 characters and preview invocations with VERCEL_ENV set to preview are rejected.

Each successful sweep returns 204 and attempts up to 20 queued jobs. Monitor failed jobs separately. A 503 signals startup or sweep failure. Invocations can overlap, and a timeout after external delivery can cause a duplicate on retry. Deduplicate webhooks by job ID. The 150-second function budget is shorter than the three-minute job lease. Minute polling may keep the database awake and incur usage charges.

[Vercel function limits](https://vercel.com/docs/functions/limitations) include a default 4.5 MB request and buffered response ceiling. Base64 expands documents by about a third. Large imports, workspaces and downloads can fail even within application limits. Use self-hosting for larger files. The three server fonts total 1,321,328 bytes. Check the actual uncompressed function including Sharp and its Linux binaries against the standard 250 MB limit. Platform packaging and timings have not been measured. Add perimeter rate controls and verify trusted proxy handling before exposing traffic. Application counters are instance-local.

## Verification

Run `npm ci`, `npm run build` and `node --import tsx --test tests/portability.test.ts`. The tests check authorization, safe startup failure and packaging rules. A separate loopback run against an empty PostgreSQL database verified two concurrent health requests, unauthenticated workspace rejection, an unknown API path and an authorized empty sweep.

Before release, verify hosted rewrites preserve paths and query strings, same-origin JSON posts, security headers, embedded signing policy, cron timing, real database connections, independent backup recovery and PDF round trips with synthetic data. Test at expected document sizes and concurrency. Confirm no preview can reach production data or delivery channels.
