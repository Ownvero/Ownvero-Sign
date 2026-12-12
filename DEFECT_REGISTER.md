# Defect register

The impact and priorities below apply to the evaluation build. P0 blocks public use or customer cutover. P1 needs resolution or a narrower agreed launch scope. P2 is a quality improvement. A locally resolved item can still need production monitoring.

## Open

| ID | Priority | Finding | Required evidence to close |
|---|---|---|---|
| R01 | P0 | Image decoding now uses disposable same-user children. Native allocations, shared network access and browser PDF and DOCX resources still need limits | Isolate untrusted decoders with enforced CPU, memory, time, filesystem and network limits. Verify hostile and damaged file handling under load |
| R02 | P0 | V1 import is limited to eligible completed records. Other data and live permissions cannot be switched safely | Map and reconcile every source category, test active workflow continuity and rollback on an authorised isolated customer copy |
| R03 | P0 | A sender can access active personal links for manual handoff. Link access alone cannot prove identity. Installation secret loss or compromise affects evidence and stored secrets | Define assurance requirements by transaction, mandate appropriate factors, verify independent key backup, recovery, rotation and protected external evidence anchoring |
| R04 | P0 | Production ingress, tenancy, privacy, retention and recovery have no independent operational sign-off | Review permissions, reverse proxy, egress, key custody, legal basis, retention in backups and recovery objectives. Complete independent security and privacy review |
| R05 | P1 | Container runtime and hosted adapters lack target-platform verification. Startup executes DDL and in-process request limits do not span instances | Run Docker first-start, upgrade and restore. Before optional hosting, test target payload limits, pooling, cron and perimeter controls |
| R06 | P1 | Connected mail, SSO and model endpoints have fixture coverage only. SMTP submission does not confirm inbox delivery | Exercise controlled provider tenants, token revocation, size limits and recovery. Keep integrations off until verified |
| R07 | P1 | Markup and visual imports cannot round-trip source PDFs or Word layouts. Image-only pages lack text alternatives. Limited script coverage | Retain source assets, add Office fidelity and accessible text handling, broaden typography and verify page and field alignment across viewers |
| R08 | P1 | No dedicated request intake, external negotiation, live collaboration, approval policy engine, bulk repository updates or escalation tree | Complete separate user journeys with role, concurrency and audit tests. Validate agreement templates with authorised reviewers |
| R09 | P1 | No trusted time, archival revocation data, qualified trust connector or payment adapter | Select operator-owned providers, document prerequisites and failure paths, test sandbox credentials and independent validation before exposing controls |
| R10 | P1 | External delivery is at least once. Dispatch checks cancel superseded jobs, but a revocation can still race an external submission. A failed acknowledgement may duplicate mail. Owner suspension is separate from recipient authority | Verify cancellation, retry and notification policies with real providers. Void or replace affected personal links during access incidents |
| R11 | P1 | Database-backed file storage, complete workspace responses, synchronous batch rendering and large attachments have limited scale evidence | Establish operational limits with sustained mixed workloads, interruption and recovery drills, storage growth, paging and retention measurements |
| R12 | P1 | Chrome coverage omits formal screen reader testing, some field combinations, touch devices and other browser engines | Complete keyboard, low-vision, assistive technology and physical-device sign-off on every critical journey |
| R13 | P2 | CSS specificity diagnostics and a large initial JavaScript chunk remain | Review cascade ordering against screenshots and profile route-level splitting before changing the bundle |
| R14 | P1 | Administration has one owner per new workspace, shared mail, a global email identity and no automated password reset or lost-factor replacement. One-use codes support password login | Verify recovery and ownership transfer, auditable invitation management and organisational account policies before wider onboarding |

## Reproduced and resolved locally

| ID | Observed problem | Change and regression evidence |
|---|---|---|
| F01 | Missing multilingual glyphs after font subsetting | Embedded complete text fonts, reject unavailable glyphs and verified output in independent readers. [PDF evidence](docs/PDF.md) |
| F02 | A modified prior decision could invalidate later completion | Verify keyed decision receipts and audit continuity before subsequent actions. [HTTP tests](tests/workflow.integration.ts) |
| F03 | Transparent marks could express no visible signature | Decode and test visible image content. [PDF tests](tests/pdf.test.ts) |
| F04 | A hidden worktree path prevented serving the embedded page | Serve from the explicit web root and verify frame restrictions. [Embed test](tests/embed.test.ts) |
| F05 | Mobile editor and form controls clipped or wrapped poorly | Adjusted header, editor and responsive styles. [Mobile editor](docs/screenshots/studio-mobile.png), [signing](docs/screenshots/signing-mobile.png) |
| F06 | Replaying a batch key with changed recipient count returned success | Bind the entire ordered request to the key. Shorter and longer retries return 409. [Regression](tests/workflow.integration.ts) |
| F07 | A tampered final PDF could be mailed from the queue | Recheck file and proof at delivery. Local SMTP sink received nothing until original bytes were restored. [SMTP regression](tests/smtp.integration.ts) |
| F08 | A variable occurring only in the title could not be populated | Recognise the whole title and verify substituted preview after reload. [Chrome regression](tests/journey.spec.ts) |
| F09 | A growing test suite exhausted the shared request limit in an unrelated login test | Separate HTTP test fixtures. Confirmed repeated login attempts still return 429. [Membership](tests/membership.integration.ts) |
| F10 | Reusable setup authority after creating a workspace | Serialize initial provisioning, close it automatically, preserve invitations and explicitly opt in to multi-workspace provisioning. [Contention test](tests/bootstrap.integration.ts) |
| F11 | The mailer could dispatch a superseded code, locked link or internal notice for a suspended member | Authenticate the job and encrypted content, recheck the current grant or member, cancel stale jobs before dispatch. [Local SMTP test](tests/smtp.integration.ts) |
| F12 | A matching build repeated schema alterations while an existing connection was active, causing a deadlock during parallel tests | Store a transactional fingerprint of schema inputs and skip identical work. [Held-reader regression](tests/bootstrap.integration.ts) |
| F13 | An older default Node prevented local start despite an installed compatible runtime | The shell launcher finds a compatible runtime for this process. Fresh install and restart on macOS selected Node 22.22.2 with a Node 18.17.0 default |
