# Release decision · 2.0.0-rc.1

14 December 2026 · [Independent V2 rebuild](https://github.com/kierantrestain/Ownvero-Sign/tree/rebuild/pactora-v2)

**Use synthetic records in a private evaluation environment. External access, real contracts, production migration and commercial distribution remain blocked.** The package identifier marks a candidate for engineering evaluation. No stable release, tag, branch merge, production change or customer migration has been authorised or performed.

| Gate | State | Boundary |
|---|---|---|
| ENGINEERING VERIFIED | **Yes, for the recorded scope** | [Application b312ac1](https://github.com/kierantrestain/Ownvero-Sign/commit/b312ac1a1ddf5cfc61f2624baf0fb98f4d07051e) passed 61 unit and boundary cases, 45 HTTP and PostgreSQL cases and 11 journeys in each of three browser engines. [Packaging 8459354](https://github.com/kierantrestain/Ownvero-Sign/commit/8459354a7a340556b1306638dc451c5cd02781ff) adds the tested runtime and backup configuration. |
| READY FOR INTERNAL TESTING | **Limited** | Linux AMD64, isolated users, controlled files, synthetic agreements, local services and fixture integrations. No unrestricted internal pilot. [Start here](INTERNAL_TESTING_GUIDE.md). |
| MIGRATION APPROVED | **No** | No authorised customer rehearsal, verified transfer of all authority or approved cutover and rollback. Preserve V1, its keys, original PDFs, audit history, grants and active ceremonies. |
| COMMERCIAL RELEASE APPROVED | **No** | R01–R04 remain P0. Unresolved product, platform, provider, licence and independent review requirements remain in the [defect register](DEFECT_REGISTER.md). |

## Required evidence for a new decision

1. **Engineering and operations** must demonstrate effective isolation on the deployment host, recovery under realistic data volume, monitored HTTPS operation, revocation, retention and provider failure handling. Review all open R05–R14 items against the intended scope. Retest any changed application or image.
2. **The data owner and migration operator** must authorise a representative offline copy, resolve every unsupported record and active request, reconcile historical evidence and rehearse reversible cutover. See [the migration guide](MIGRATION_GUIDE.md).
3. **Provider administrators** must approve test tenants and verify live behaviour for each enabled integration. Require independent identity and trust evidence for transactions that need it. Keep optional integrations disabled until qualified.
4. **Product, legal, security, accessibility and privacy reviewers** must assess the actual release and operating model. Record named decisions, scope and dates outside the application. Include [licensing](LICENCE_REGISTER.md), real-device exercises, jurisdictional obligations and support terms.

The engineering checks do not confer these approvals. See the [build report](FINAL_BUILD_REPORT.md), [security findings](SECURITY_REPORT.md), [workload results](PERFORMANCE_REPORT.md) and [capability matrix](CAPABILITY_MATRIX.md).
