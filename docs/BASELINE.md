# Discovery on 12 December 2026

Destination kierantrestain/Ownvero-Sign was public, empty, with main configured and no releases or refs. Its empty root commit preserves that name. Rebuild work is isolated. No old branch or release was moved.

[Ownvero/PACTORA](https://github.com/Ownvero/PACTORA) had these tips at inspection.

| Branch | Commit | Finding |
|---|---|---|
| claude/magical-rubin-34ojfa | 660c7b1e5b614145a998305aac671e9963788592 | Default. Builder, renewals, signatures and deployment foundation. Direct ancestor 22 commits behind main. |
| claude/exciting-bardeen-lcwt8a | 0b0b8491656d83ff91b2ea2f98ff41e41caac166 | Ancestor with 1.1 report and mail work |
| claude/awesome-edison-9psx27 | 8fb7ae126f7f0be238197064dfad666265eafc96 | Ancestor with release notes and smoke test |
| compliance/product-licensing-20261202 | 9988e6ddafda83570f617f3c4fd6d04b43465a1a | Divergent licence evidence only, no application delta |
| main, v1.2.0 | 6a3b00286aa1dad75062e63cc7db8c1e2793c23f | Most complete. Sole published release dated 1 December with SHA256SUMS, SBOM and source archive. |

[Source at release](https://github.com/Ownvero/PACTORA/tree/6a3b00286aa1dad75062e63cc7db8c1e2793c23f) uses Next 16, React 19, Node 24, Better Auth, pg, pdf-lib, PDF.js, forge and nodemailer. The 44 SQL migrations through multi_tenant_organizations applied to a fresh local PostgreSQL 17 database. Membership and RLS, hashed signing tokens, teams, evidence events, separate file keys, mail accounts, API keys and webhook deliveries are separate migration concerns. Read the old data plus object storage together. The last migration attaches older rows to org_default and adds commercial entitlements, which V2 does not require.

Inventory included 154 test/spec files, the db, services, auth, builder, agreement, retention and signing modules, CI, selfhost, security, release and updater workflows, Compose and Vercel schedules. The historical report's passing counts are not V2 evidence. The root Compose defines a database only. Scheduled jobs are coupled to deployment configuration. Historical release links still name a different repository, and a default-only checkout misses multi-tenancy. Do not infer current operational or security readiness from that branch or reuse its deployment secrets.
