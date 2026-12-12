# PACTORA V2 · Release decision

**12 December 2026 · 2.0.0-alpha.2 · GO for isolated evaluation. NO-GO for live customers or migration.**

Tested application [f8119cc6363d176707e3e16392c9bcd2db4ab402](https://github.com/kierantrestain/PACTORA/commit/f8119cc6363d176707e3e16392c9bcd2db4ab402) on [rebuild/pactora-v2](https://github.com/kierantrestain/PACTORA/tree/rebuild/pactora-v2). Documentation, test output and screenshots follow in a separate commit. The default branch, upstream repository and production infrastructure were left alone during this upgrade. [Prior report](https://github.com/kierantrestain/PACTORA/blob/124e2db/FINAL_BUILD_REPORT.md) · [Discovery](docs/BASELINE.md)

| Decision | Outcome | Basis |
|---|---|---|
| Engineering evaluation | **GO** | A private Mac installation, approval and signing, portable evidence and a database restore worked with synthetic data. |
| Product release | **NO-GO** | Decoder isolation, identity policy, file fidelity, full migration, some team workflows and accessibility testing remain open. |
| Commercial launch | **NO-GO** | Independent security, privacy and licence review, operations, provider checks and market validation remain open. |

[Start locally](docs/LOCAL.md) · [Capability matrix](CAPABILITY_MATRIX.md) · [Security review](security_best_practices_report.md) · [Defect register](DEFECT_REGISTER.md) · [Run the tests](docs/TESTING.md)

![Prepare an agreement in a guided form](docs/screenshots/guided.png)

## What makes the workflow worth trying

A small business can start with the scope, signer and fee. A single entry supplies the draft, quote and internal value. The owner reviews the actual PDF and each recipient’s fields, authorises delivery, then checks any returned file locally against signed records. The same agreement provides notice dates, obligations and a linked renewal. The installation can retain these records and operate without a paid sending service.

Recipient preview, pre-send checks and date tracking are established category features. See [Docusign preview](https://support.docusign.com/s/document-item?_LANG=enus&bundleId=ulp1643236876813&language=en_US&rsc_301=&topicId=oeg1578456408976.html), [PandaDoc checks](https://support.pandadoc.com/en/articles/15002199-pre-send-checks) and [Juro tracking](https://juro.com/track). The proposition to test with users is the combination of guided preparation, customer control and independently checkable exports. No head-to-head usability or market ranking study was run.

### First use and sender review

A [Mac launcher](Start%20Pactora.command) and `npm run local` select a compatible installed runtime and create an isolated loopback installation. No preexisting database credentials, mail configuration or environment file are needed. The terminal displays a one-time provisioning code privately. First-owner provisioning closes under a database lock. **Settings → Security & access** supports authenticator enrolment, recovery codes, session management, invite withdrawal and key revocation.

The standard studio checks for missing variables, invalid date order, field collisions and routing problems. It calls out differences between one-off quotes and tracked values and warns about unprotected links. A mismatched review PDF returns 409 and keeps the draft editable. The reviewed digest is optional at the HTTP boundary. Separate bulk, form and API paths do not all present the studio review.

![Review before locking the agreement](docs/screenshots/review.png)

### Signing and ownership

On a phone, **Next** moves to the next outstanding field, signature or consent. The last signer can retrieve one completed PDF for ten minutes. A successful action clears the signing fragment from the current address. An earlier signer needs a delivered copy or the sender’s help. A grant can be lost if the response is interrupted. The sender can retrieve the completed files from the workspace.

**Verify files** checks three fingerprints, the installation signature and the history through completion. A comparison file stays on the device. The ZIP holds the three PDFs, proof, public key, checksums and instructions. Use a separately authenticated public key for independent verification. Attachments and later lifecycle events remain separate.

![Successful verification of three files](docs/screenshots/verified.png)

## Verification record

**64 passing cases, zero skipped.** Test host used macOS, Node 22.23.4, PostgreSQL 17.3 and Chrome. The packaged launcher also exercised Node 22.22.2. Tests ran locally, independently of hosted CI.

| Check | Result |
|---|---|
| [Unit, PDF and integration boundaries](docs/evidence/unit.tap) | 41 passed. Includes worker limits, permissions, launcher safeguards, agreement checks and provider fixtures. |
| [PostgreSQL and HTTP](docs/evidence/postgres.tap) | 17 passed. Includes concurrent setup, recovery and signing, isolated SMTP, cross-workspace denial, tampering, migration and benchmarks. |
| [Chrome](docs/evidence/browser.txt) | Six passed in 40.3 seconds on compiled assets. Separate recipient sessions, signing by a separate account, guided drafting, import, revisions, renewal, MFA recovery and suspension. |
| Build, type checking and lint | TypeScript, production build and lint succeeded. Biome emitted 39 warnings and 277 informational messages across 75 files. Vite ignored library directives and reported a 754.49 kB entry chunk, 240.18 kB gzip. |
| Astryx | 27 passed, zero warnings or failures and 11 information messages. The built-output check omits source JSX. |
| npm audit and [SBOM](sbom.cdx.json) | Zero reported vulnerabilities at check time. 340 components in the local inventory. Container OS packages and independent penetration testing are outside this result. |
| [Clean local startup](docs/LOCAL.md) | Extracted a Git archive on a Mac with Node 18.17.0 selected. The launcher found 22.22.2. Verified a private interactive prompt, unauthenticated denial, first owner, second setup refusal, Ctrl+C, cached restart without a new setup code and password sign-in. |
| Operational checks | Compose configuration passed. Docker runtime unavailable. No live hosted deployment, mail provider, identity tenant or remote model was exercised. No Linux, Windows or physical-device sign-off. |

Parallel test startup exposed a database deadlock from repeated schema changes. A held-reader regression reproduced blocking, then passed after the application began storing a transactional schema fingerprint. Startup still requires a maintenance window for changed schemas. The SMTP suite reproduced obsolete deliveries. The new worker authenticates encrypted contents and routing, then rechecks recipient authority or membership before dispatch. **Drain and reconcile old jobs before upgrading.** See [operations](docs/OPERATIONS.md).

### Independent integrity and recovery

The exported browser ZIP passed its SHA-256 manifest. The [offline verifier](scripts/verify.ts) checked the installed key, nine events and the three PDFs. Chrome detected a locally altered file. pypdf confirmed two source pages with accented Latin and Greek text. pyHanko reported intact, unchanged signatures with ENTIRE_FILE coverage for both output PDFs under an explicitly pinned disposable RSA certificate. This test certificate supplies no public or qualified trust. An operator certificate is optional and separate from the participants’ decisions. [PDF limits](docs/PDF.md)

| Browser export | SHA-256 |
|---|---|
| source.pdf | `a2a8db87a375c278935b43f8c422abdf5c8ab9adc38c1483d8a72d3af9740edb` |
| final.pdf | `13fcb9e886d57df42530616c76280bf1bf6d681410f6716fad4f34cf3a53f13a` |
| certificate.pdf | `3e2354d1f7ed6671a1da95d096493c22e5fc28be72e45f43c9475527e3d47b37` |

A logical backup of the browser database was restored into a new empty database. Counts and digests matched for all 27 public tables. A read-only pass checked six documents, 26 events, three decisions and both completed packages. SQL reported zero source or final digest mismatches. No customer data was used.

The migration suite reused the isolated V1.2.0 fixture with all 44 historical migrations. The two-page completed archive, four historical file keys, audit history, PDF validation and repeat reconciliation passed. Active requests, users, credentials, grants, live drafts and integration settings remain outside the importer. **Keep V1 available.** [Migration and rollback](docs/MIGRATION.md)

### Local workload

[HTTP sample](tests/bench.integration.ts) against PostgreSQL with synthetic data, concurrent test activity, no operator signing and no real mail. These samples do not predict production capacity.

| Operation | Milliseconds |
|---|---|
| Three ten-page previews | 882, 564, 647 |
| Ten searches against 100 drafts | 12, 7, 6, 6, 6, 6, 6, 5, 6, 4 |
| Create and route ten documents | 2,246 |
| Eight concurrent signatures through completion | 545 |

## Browser evidence

| Journey | Captures |
|---|---|
| Entry and workspace | [First owner](docs/screenshots/login.png) · [First agreement](docs/screenshots/home-empty.png) · [Desktop](docs/screenshots/home.png) · [Tablet](docs/screenshots/home-834.png) · [Phone](docs/screenshots/home-390.png) · [Dark mode](docs/screenshots/home-dark.png) |
| Prepare and review | [Studio](docs/screenshots/studio.png) · [Mobile studio](docs/screenshots/studio-mobile.png) · [Placement](docs/screenshots/fields.png) · [Redlines](docs/screenshots/redline.png) · [Approval](docs/screenshots/approval.png) |
| Sign and manage | [Next on phone](docs/screenshots/next-mobile.png) · [Consent](docs/screenshots/signing-mobile.png) · [One-use copy](docs/screenshots/recipient-complete.png) · [Agreement](docs/screenshots/agreement.png) · [Calendar](docs/screenshots/calendar.png) · [Mobile calendar](docs/screenshots/calendar-mobile.png) |
| Workspace areas | [Documents](docs/screenshots/documents.png) · [Templates](docs/screenshots/templates.png) · [Agreements](docs/screenshots/agreements.png) · [Approvals](docs/screenshots/approvals.png) · [Contacts](docs/screenshots/contacts.png) · [Activity](docs/screenshots/activity.png) · [Settings](docs/screenshots/settings.png) |

## Conditions for wider use

1. Isolate native processing with OS-enforced limits, validate ingress and egress controls, establish identity requirements, protect keys and complete independent security and privacy review.
2. Test the target installation, real integration tenants and backups under representative load. Exercise supported browsers and assistive technologies.
3. Close or explicitly scope remaining [product gaps](CAPABILITY_MATRIX.md), including import fidelity, collaboration, policy-based approvals, external negotiation, trust providers and recovery.
4. Verify complete migration and rollback on an authorised copy before customer cutover. Any production change still requires owner approval.
