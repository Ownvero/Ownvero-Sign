# Ownvero Sign V2.0.0-rc.1 · Internal build report

14 December 2026 · Linux AMD64 · [Release decision](RELEASE_STATUS.md) · [Installation and exercises](INTERNAL_TESTING_GUIDE.md) · [Screenshots](docs/screenshots)

**Ready for isolated, synthetic internal testing. Production migration and commercial release are blocked.** The documented journeys are working on this configuration. The full commercial brief remains incomplete. R01–R04 require additional engineering, deployment evidence and independent decisions. No stable version, public deployment, legal status, provider approval or customer cutover is represented by this build.

## Source record

| Checkpoint | Scope |
|---|---|
| [e1a4144f4be7113bd894853bc8953be2ba47c0c6](https://github.com/kierantrestain/Ownvero-Sign/commit/e1a4144f4be7113bd894853bc8953be2ba47c0c6) | Recovered the remote rebuild branch and the [previous report](https://github.com/kierantrestain/Ownvero-Sign/blob/e1a4144f4be7113bd894853bc8953be2ba47c0c6/FINAL_BUILD_REPORT.md). Reproduced the 64 alpha checks and 27-table recovery locally. |
| [6a3b00286aa1dad75062e63cc7db8c1e2793c23f](https://github.com/Ownvero/PACTORA/tree/6a3b00286aa1dad75062e63cc7db8c1e2793c23f) | V1 reference, all 44 migration files applied to disposable test clusters. No V1 writes or real customer data. |
| [b312ac1a1ddf5cfc61f2624baf0fb98f4d07051e](https://github.com/kierantrestain/Ownvero-Sign/commit/b312ac1a1ddf5cfc61f2624baf0fb98f4d07051e) | Application, tests, dependency lock, production build, launcher and browser evidence. |
| [730fa3597034cb2f3342cbe7c458c791476382ef](https://github.com/kierantrestain/Ownvero-Sign/commit/730fa3597034cb2f3342cbe7c458c791476382ef) | Compose parser address limit adjusted after the container runtime failed intermittent health checks. |
| [8459354a7a340556b1306638dc451c5cd02781ff](https://github.com/kierantrestain/Ownvero-Sign/commit/8459354a7a340556b1306638dc451c5cd02781ff) | Final packaging inputs. Database backup and restore scripts now ship under the unprivileged database user. The application and test source are unchanged since b312ac1. |

Work used six isolated specialist worktrees, reviewed integration commits and the independent rebuild branch. Verification used local resources. No hosted Actions run was requested. See [progress and continuation](BUILD_PROGRESS.md), [the source and competitor ledger](docs/RESEARCH.md) and [the capability matrix](CAPABILITY_MATRIX.md).

## What the candidate adds

- **Preparation.** Fifteen guided starts, visual paragraph and table editing, columns, print themes, named versions, reviewed wording, image descriptions, limited single-script RTL rendering, separate PDF and Word originals and conservative handling of protected content. [Rendering](docs/PDF.md) and [upload limitations](docs/UPLOADS.md).
- **Signing.** Review digests for direct routing, approval release, personalised batches and public forms. Policy-controlled private delivery, enrolled-member second factors, scheduled release and individual signed receipts with interrupted-submission and download recovery. [Signing policies and receipt protocol](docs/API.md).
- **Agreement management.** Intake, guest comments and passage-level redlines, reviewer gates, stale-change checks, linked changes, recurring obligations, escalation, calendar, activity, reports and reviewed bulk actions. [Lifecycle guide](docs/LIFECYCLE.md).
- **Commerce and intelligence.** Currency-sensitive exact prices, separate recurring values, optional one-time Stripe Checkout, signed event reconciliation, cited lexical questions, comparisons, review rules and optional model-assisted preparation. [Payments](docs/PAYMENTS.md) and [review](docs/INTELLIGENCE.md).
- **Operations.** Two-factor recovery and transfer, shared throttling, paginated lookup, encrypted backups, key rotation, staged V1 review, scoped REST access, Node SDK, restricted status lookup via MCP and reviewed product handoffs. [Bridges](docs/BRIDGES.md), [key custody](docs/KEYS.md) and [migration](MIGRATION_GUIDE.md).

Manual signing runs without a subscription, hosted database, external mail service, payment provider or model. A self-hosted operator still supplies hardware, secure storage and administration. Any commercial purchase, support and third-party service terms require separate agreement.

## Executed checks

The 61 + 45 + 33 results below are **139 passing test executions**. The same eleven browser journeys ran in each engine. The baseline, Compose repetitions, operational drills and specialist measurements are separate.

| Run | Result and evidence |
|---|---|
| [Recovered alpha.2](docs/evidence/rc1/baseline.txt) | 41 unit and boundary, 17 PostgreSQL and six Chromium cases. The original 27 public table digests matched. Both operator-sealed PDFs passed the disposable-root check. |
| Production build | Node 24.22.3, npm 11.19.1, TypeScript, Vite and server compilation succeeded. [Astryx doctor](docs/evidence/rc1/astryx.txt) returned 27 passes, no warnings or failures and 11 informational checks. The built-output inspection did not assess source purity. Lint exited successfully with 47 warnings and 568 information diagnostics. Bundling warned about ignored library directives and chunk size. |
| [Unit and boundary](docs/evidence/rc1/unit.txt) | 61 passed, zero skipped. Includes rendering, authentication fixtures, extraction, signing rules, backup authentication and tampering. |
| [Database and HTTP](docs/evidence/rc1/postgres.txt) | 45 passed, zero skipped with PostgreSQL 17.12. Includes races, replay, denial, isolation, stale writes, local SMTP failure, lease recovery, scheduled dispatch, webhook retries, legacy drift, transaction and restore checks. |
| [Chromium 160](docs/evidence/rc1/chromium.txt) · [Firefox 162](docs/evidence/rc1/firefox.txt) · [WebKit 27.2](docs/evidence/rc1/webkit.txt) | 11/11 each using Playwright 1.66.0. The Linux host used additional userspace libraries and skipped the Playwright host-prerequisite check. WebKit used software rendering settings. Phone and tablet sizes were emulated. |
| Guided preparation | Automated first click through manual signing link took 5.356 s in Chromium, 20.308 s in Firefox and 17.904 s in WebKit. Human preparation under two minutes is unverified. [Workloads and methodology](PERFORMANCE_REPORT.md). |
| [Accessibility](docs/evidence/rc1/accessibility.ndjson) | axe-core 4.14.1 found no automated violations or horizontal overflow on setup, Home, editor, visual editor and the mobile signer after fixes. Some label and contrast checks were inconclusive. Real devices, screen readers, print accessibility and formal conformance remain open. |
| [Downloaded evidence](docs/evidence/rc1/pdf.txt) | ZIP checksums and the offline verifier passed for the two-page source, final PDF, certificate and ten-event chain. pyHanko 0.38.2 checked one intact signature per output covering the entire file against a separately supplied disposable test root. pypdf 7.3.1 extracted source text. No qualified assurance, trusted time or archival revocation evidence. |
| [Native launcher](docs/evidence/rc1/launcher.txt) | Clean source archive, Linux start, health, bootstrap, shutdown and restart. The setup generator refused to overwrite keys. The non-interactive test emitted no setup code. |
| [Compose](docs/evidence/rc1/compose.txt) and [reinstallation](docs/evidence/rc1/reinstall.txt) | Guided signing and PDF plus Word import passed against the running AMD64 services. After fixing the separate database staging scripts, the container backup and restore reconciled. The exported image pair loaded and started without a build or pull on a new named volume. All three services were healthy and the served notices matched source. |
| [Encrypted recovery](docs/evidence/rc1/restore.txt) and [rollback drill](docs/evidence/rc1/rollback.txt) | Registered a disposable signing pin with OpenSSL. Reconciled all 37 public tables, 16 documents, two originals, 71 events, five decisions and four packages. A populated target was refused. A second fresh restore excluded a later marker. This was a same-host drill without a live version cutover. |
| [Security](SECURITY_REPORT.md) and [licensing](LICENCE_REGISTER.md) | npm audit reported zero advisories. Trivy reported zero high or critical findings on the final two effective image filesystems. Earlier images were rejected. Review the scanner caveats, resource limits, licence gaps and inventories before any distribution. |

The local model-independent evaluation used twelve synthetic held-out documents. It correctly extracted 31 of 36 expected facts with no incorrect proposals in that set. Nine of twelve questions retrieved the expected top passage. Twelve of twelve unrelated questions abstained. The suite checked 63 citations and twelve contrasts. Small fixtures cannot establish legal accuracy, multilingual generalisation or robustness against hostile manuscripts.

## Provider and deployment boundaries

| Surface | Actual evidence | Outstanding |
|---|---|---|
| SMTP, Gmail, Workspace and Microsoft 365 | Real loopback SMTP sink. OAuth, MIME and refresh fixtures. | No authorised live mailbox submission, shared-mailbox delegation, revocation or inbox delivery test. |
| SSO and trust | Local signed OIDC responses, TOTP, independently checked operator PDFs. | Live issuer and identity provider, trusted time, revocation, qualified trust service and archival profile. |
| Stripe | Signed SDK webhook fixtures with duplicate, failed and refund paths. | No authorised live or sandbox Checkout acceptance, recurring billing or provider settlement. |
| AI and product connections | Synthetic retrieval and inference fixtures, local conversions, service-key, status and replay tests. | No external model quality validation, live subscription or end-to-end Ownvero product rollout. |
| Platforms | Linux AMD64 native and Docker, three browser engines. | Physical mobile devices, ARM64 and Windows. Current macOS build unverified. No hosted deployment. |

External approval alone cannot complete the remaining implementation. Examples include full Word layout and editable PDF fidelity, mixed-direction text, OCR, live co-editing and full-document tracked negotiation, larger workspace pagination, broader approval authority, recipient-driven pricing, advanced identity and full V1 continuity. The [defect register](DEFECT_REGISTER.md) and [matrix](CAPABILITY_MATRIX.md) retain the detailed limits.

## Deliverables

Use the source ZIP or tarball and optionally the paired Linux AMD64 image archive. Verify the external SHA256SUMS before extraction, then verify the tracked files using the source package's SHA256SUMS. The checksums provide integrity checks only. No production credentials or operator certificate are bundled. See the [installation guide](INTERNAL_TESTING_GUIDE.md), [fictional business exercises](docs/DEMO.md), [screenshot gallery](docs/screenshots) and [release status](RELEASE_STATUS.md).
