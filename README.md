# Ownvero Sign V2

Self-hosted document preparation, electronic signing and agreement management. This independent TypeScript application runs on Node, React and PostgreSQL. It needs no paid service for a manual signing exchange.

**2.0.0-rc.1 · tested and approved for release by Ownvero**

Try it with the [demonstration businesses](docs/DEMO.md). See the [capability matrix](CAPABILITY_MATRIX.md), [known issues](DEFECT_REGISTER.md) and [security review](SECURITY_REPORT.md) for what this release covers. The [build report](FINAL_BUILD_REPORT.md) and [testing guide](INTERNAL_TESTING_GUIDE.md) record the verification behind it.

![An editable services agreement prepared from a short brief](docs/screenshots/guided.png)

## Start on your computer

On a Mac, open **Start Ownvero Sign.command** from a trusted, extracted copy. From a terminal on macOS or Linux, run the following in the project folder.

```sh
npm run local
```

Requires Node.js 22.22+ with npm and PostgreSQL 17 server tools. The launcher can find a compatible Node installation even if your shell uses an older version. It installs locked packages, builds the app and starts a separate private database. The first run needs internet access. No existing database login, Docker, SMTP or API key is needed.

Open [127.0.0.1:4317](http://127.0.0.1:4317) and paste the setup code from the terminal. Create an owner account, then choose **Guide me through it**. Press **Ctrl+C** to stop. Start the same way to resume. Keep the folder private and outside cloud sync. See the [local guide](docs/LOCAL.md) before moving or upgrading it.

**This mode is for evaluation on one computer.** Try signing in a private browser window. Remote recipients require a separately configured HTTPS installation. See the [security review](SECURITY_REPORT.md). Linux imports and drawn or uploaded signatures require bubblewrap with user namespaces and util-linux. Use [Compose](docs/OPERATIONS.md) for a separate networkless parser.

## Use a separately managed database

Use Node 22.23.4, npm, OpenSSL and PostgreSQL 17. Run in the directory containing package.json. The following assumes a local PostgreSQL login for your OS user with permission to create a database and connect on localhost. For a password-authenticated server, supply a private connection URL for a dedicated **empty** database instead. Startup creates the schema.

```sh
npm ci
npm run build
createdb ownvero_sign_eval
(
  set -euC
  umask 077
  {
    printf 'DATABASE_URL=postgresql://localhost/ownvero_sign_eval\n'
    printf 'APP_URL=http://127.0.0.1:4317\n'
    printf 'SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'ENCRYPTION_KEYS=%s\n' "$(openssl rand -hex 32)"
    printf 'EVIDENCE_SEED=%s\n' "$(openssl rand -hex 32)"
    printf 'SETUP_KEY=%s\n' "$(openssl rand -hex 32)"
  } > .env
)
npm start
```

The sample URL uses local TCP. Adjust authentication in the private file to match the evaluation database. Visit [127.0.0.1:4317](http://127.0.0.1:4317). Use the setup key from the private file in the first owner form. Setup closes after the first workspace. Clear that key and restart after onboarding. Escrow each installation key and register the public verification fingerprint independently. See [key custody](docs/KEYS.md) and [authenticated recovery](docs/BACKUP.md).

Alternatively, follow the [Compose instructions and recovery procedure](docs/OPERATIONS.md). For a Windows workstation use Linux containers under Docker Desktop or a WSL2 Linux installation. This candidate was exercised on Linux AMD64. Windows and ARM64 qualification remain open.

## Try the workflow

1. Choose **Guide me through it** and enter a signer, scope and fee. A services agreement carries the fee into both the quote and the internal agreement value. Opening the draft sends nothing.
2. Check the PDF. Add an approver and a different signer. Place a field if you need a signature on a specific page. Every signer also appears on the completion page.
3. Choose **Request approval**. Review each recipient’s fields, address, access settings and order. Follow any issues back to the editor. Confirm to freeze the reviewed PDF.
4. With mail disabled, privately copy the link into a separate browser session for the approver. Treat each link as a credential. Approve, return to the sender view and choose **Send for signature**.
5. Open the new link as the signer, follow **Next**, enter your signature and explicitly consent. Keep the private retrieval key separate from the signing link. Use it to recover an interrupted submission, fetch a signed decision receipt or download a completed copy for up to 30 days after completion. See [receipt handling](docs/API.md#participant-receipts-and-download-recovery). The sender can choose **Verify files**, compare a PDF locally and download the evidence pack.
6. Record an end date and notice period. Use **Next actions** and the Agreements calendar to find deadlines, then create a linked renewal.

All V2 completions include an installation-signed evidence package. An embedded PDF signature requires an operator-supplied signing key. See [PDF limitations and cryptographic verification](docs/PDF.md). No qualified signature or independent identity service is included.

## Technical guide

- [Baseline and historical branches](docs/BASELINE.md) · [research and design inputs](docs/RESEARCH.md) · [architecture decisions](docs/adr) · [domain terms](GLOSSARY.md)
- [API, signed webhooks and embeds](docs/API.md) · [mailboxes](docs/MAILBOXES.md) · [SSO](docs/SSO.md) · [agreement review](docs/INTELLIGENCE.md)
- [Lifecycle](docs/LIFECYCLE.md) · [payments](docs/PAYMENTS.md) · [imports](docs/UPLOADS.md) · [product handoffs](docs/BRIDGES.md)
- [V1 migration rehearsal](MIGRATION_GUIDE.md) · [optional hosting adapter](docs/PORTABILITY.md) · [verification guide](docs/TESTING.md) · [milestones](BUILD_PROGRESS.md)
- [Release status](RELEASE_STATUS.md) · [performance](PERFORMANCE_REPORT.md) · [licence register](LICENCE_REGISTER.md)
- [MIT licence](LICENSE) · [third-party notices](THIRD_PARTY_NOTICES.md) · [browser notices](public/licenses.txt) · [CycloneDX SBOM](sbom.cdx.json)

The server owns authorisation, transitions and financial calculations. PostgreSQL stores private files, versions, decisions, evidence, activity and queued deliveries in the installation. The browser renders previews locally and never needs a model. Model requests are disabled by default.
