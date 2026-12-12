# PACTORA V2 · Build report

**12 December 2026 · 2.0.0-alpha.1 · NO-GO for production and customer migration**

Tested application commit [3168130d27492853ed9365728934a2a501e7224f](https://github.com/kierantrestain/PACTORA/commit/3168130d27492853ed9365728934a2a501e7224f). The documentation and screenshots were committed separately after verification. The isolated branch is [rebuild/pactora-v2](https://github.com/kierantrestain/PACTORA/tree/rebuild/pactora-v2).

| Decision | Outcome | Reason |
|---|---|---|
| Engineering evaluation | **GO** on isolated loopback with synthetic data | The application builds from a clean checkout. The complete signing path, independent verification and database recovery passed locally. |
| Product release | **NO-GO** | File fidelity, decoder isolation, full migration, accessibility and several team workflows need more work. |
| Commercial launch | **NO-GO** | Real provider, operational, privacy, security, licence and assurance reviews remain open. No external trust or certification claim is supported. |

[Start locally](README.md) · [Full capability matrix](CAPABILITY_MATRIX.md) · [Defect register](DEFECT_REGISTER.md) · [Verification guide](docs/TESTING.md)

## Delivered behaviour

An owner created a two-page agreement, added a reviewer and signer, positioned a field and requested review. The reviewer used a separate browser. The owner explicitly sent the approved version. A mobile browser signed with consent. Completion produced a distinct final PDF, certificate and independent evidence package. The owner recorded agreement terms and created a related renewal. Chrome selected the November 2030 notice deadline and verified its date in an iCalendar download.

A separate account in a different workspace signed using its personal link. Direct access to the sender's document and completed file returned 404 in that account. An editor lost access after suspension. Other browser cases covered DOCX paragraph intake, PDF page rotation and reordering, restoring a previous revision, title variables, keyboard block arrangement, individual redline reversion and undo.

The implementation uses a React and Astryx client, a TypeScript modular monolith, PostgreSQL transactions, private database files, a durable delivery queue, PDF.js, pdf-lib and optional operator signing. Core work ran without a paid API, external identity provider or model.

## Verification record

Node 22.23.4, npm 10.9.9, PostgreSQL 17.3 and Chrome 158.0.8127.108 on the local testing host. The local gates ran independently of hosted CI.

| Check | Result |
|---|---|
| [Unit, PDF, calendar, redlines, identity and adapters](docs/evidence/unit.tap) | 29 passed, 0 skipped. Includes database-backed boundary checks with provider fixtures |
| [Real HTTP and PostgreSQL](docs/evidence/postgres.tap) | 16 passed, 0 skipped. Includes SMTP sink, concurrency, throttle, cross-tenant denial, migration and benchmarks |
| [Chrome journeys](docs/evidence/browser.txt) | 4 passed, 0 skipped in 25.4 seconds against compiled assets |
| Production build and strict TypeScript | Passed. Vite reported ignored library directives and a 724.60 kB main chunk, 231.21 kB gzip |
| Biome lint | Exit 0. 32 CSS specificity warnings and 218 informational diagnostics across 58 files |
| Astryx doctor on dist/web | 27 passed, 0 warnings, 0 failures, 11 information messages. Built-output checks did not inspect source JSX |
| npm audit and [SBOM](sbom.cdx.json) | 0 reported vulnerabilities at run time. 340 components in the local build inventory. No independent application penetration test |
| Fresh deployment smoke | Extracted the tested Git commit, ran npm ci, built, pruned development dependencies, started Node in production mode against a fresh database. Root and health returned 200, anonymous workspace returned 401, onboarding and PDF preview passed |
| Compose and hosted profile | Compose 5.8.1 configuration valid. Docker daemon unavailable. Optional handler checked on loopback. No live Vercel, Neon or public deployment |

The 49 passing cases cover the stated journeys and guardrails. They do not establish comprehensive coverage of every control. Failing regressions and remaining work are listed in the [defect register](DEFECT_REGISTER.md).

### Evidence and tampering

Independent pyHanko 0.38.2 validation reported intact signatures and **ENTIRE_FILE** coverage on the signed agreement and certificate, pinning a disposable local self-signed RSA certificate. The signer was the installation. The two participants' electronic decisions are recorded separately. pypdf 7.3.1 confirmed two source pages and Greek and accented Latin content. The [standalone checker](scripts/verify.ts) verified the Ed25519 proof and nine events through completion. Separate OpenSSL and HTTP tests rejected changed bytes, altered decisions, stale links and reused recipient actions. A modified PDF was withheld from the SMTP sink.

| File from the final browser run | SHA-256 |
|---|---|
| Approved source | `a2a8db87a375c278935b43f8c422abdf5c8ab9adc38c1483d8a72d3af9740edb` |
| Completed agreement | `143892d3fc628ef62b1495b912cad807cf3278730335e4c984f7f58980a15b58` |
| Audit certificate | `5b63e234ff5366bdee2eb0678ebd04927194484c7d1f78d37a60cec82e8f0519` |

The self-signed test certificate has no independently established public trust. See [PDF verification](docs/PDF.md) for the limits of operator signing and [research](docs/RESEARCH.md) for the distinction between electronic, digital, advanced and qualified signatures.

### Migration, recovery and ownership

The destination was initially empty. An empty root commit on main established its configured default before creating the rebuild branch and separate worktree. No force push, change of default branch, merge, production deployment or modification of the upstream repository occurred. [Discovery](docs/BASELINE.md) selected upstream main at v1.2.0, 22 commits ahead of its default branch.

All 44 historical migrations ran in isolation. An archived two-page V1 fixture with four file keys, two chained events and signed final and certificate files survived preview, import, repeat reconciliation and OpenSSL checks. The importer rejected file drift, event changes, invalid ownership and foreign storage paths. It excludes live requests, accounts, configuration and drafts. **Keep V1 available.** No customer database or storage was used. [Migration and rollback](docs/MIGRATION.md)

The final logical backup restored into a separate empty database. All 24 public-table row counts and SHA-256 manifests matched. The copy contained five documents, fourteen revisions, three decisions, twenty-five events and two completed records. A read-only pass rechecked every event chain, both evidence packages, stored decisions and file fingerprints. PostgreSQL found zero source or final digest mismatches. [Recovery runbook](docs/OPERATIONS.md)

### Local workload measurements

The [HTTP workload](tests/bench.integration.ts) used synthetic data, loopback, application source through tsx and a local database. Samples include request processing. Other database tests could run concurrently. SMTP and PKCS#12 were disabled for these timings.

| Work | Elapsed milliseconds |
|---|---|
| Three ten-page multilingual previews | 712, 472, 429 |
| Ten searches of 100 drafts, ten matches each | 9, then nine samples of 3 |
| Create and route ten individual documents | 1,429 |
| Eight concurrent signatures on one document through finalisation | 410 |

These are small engineering samples. They exclude internet delivery and do not establish throughput, percentiles or a production service level.

## Browser evidence

![Document and recipient setup](docs/screenshots/studio.png)

| Journey | Captures |
|---|---|
| Entry and workspace | [Login](docs/screenshots/login.png) · [Empty](docs/screenshots/home-empty.png) · [Desktop](docs/screenshots/home.png) · [Tablet](docs/screenshots/home-834.png) · [Phone](docs/screenshots/home-390.png) · [Dark mode](docs/screenshots/home-dark.png) |
| Compose and review | [Mobile studio](docs/screenshots/studio-mobile.png) · [Fields](docs/screenshots/fields.png) · [Redlines](docs/screenshots/redline.png) · [Approval](docs/screenshots/approval.png) |
| Sign and manage | [Phone signing](docs/screenshots/signing-mobile.png) · [Completed agreement](docs/screenshots/agreement.png) · [Calendar](docs/screenshots/calendar.png) · [Mobile calendar](docs/screenshots/calendar-mobile.png) |
| Workspace areas | [Documents](docs/screenshots/documents.png) · [Templates](docs/screenshots/templates.png) · [Agreements](docs/screenshots/agreements.png) · [Approvals](docs/screenshots/approvals.png) · [Contacts](docs/screenshots/contacts.png) · [Activity](docs/screenshots/activity.png) · [Settings](docs/screenshots/settings.png) |

## Remaining release gates

1. Isolate file processing, validate proxy and tenant controls, protect and recover keys, test sustained load and complete independent security and privacy review.
2. Reconcile every category of V1 data on authorised copies, drill a full rollback and obtain explicit cutover approval. The archive fixture is insufficient for cutover.
3. Exercise Docker startup and recovery on a supported host. Validate any chosen mail, identity, model, embed or hosted configuration with controlled test accounts.
4. Close or explicitly scope the product gaps in [the matrix](CAPABILITY_MATRIX.md), including document fidelity, collaboration, request intake, escalation, assisted access and optional payment or trust providers. Obtain separate owner approval before any production change.
