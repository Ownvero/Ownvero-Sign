# PACTORA V2

Self-hosted document preparation, electronic signing and agreement management. This independent TypeScript application runs on Node, React and PostgreSQL. It needs no paid service for a manual signing exchange.

**Evaluation build · 2.0.0-alpha.1**

Use synthetic data on an isolated installation. See the [release decision](FINAL_BUILD_REPORT.md), [capability matrix](CAPABILITY_MATRIX.md) and [open defects](DEFECT_REGISTER.md) before planning a pilot.

![PACTORA document studio](docs/screenshots/studio.png)

## Run locally

Use Node 22.23.4, npm, OpenSSL and PostgreSQL 17. Run in the directory containing package.json. The following assumes a local PostgreSQL login for your OS user with permission to create a database and connect on localhost. For a password-authenticated server, supply a private connection URL for a dedicated **empty** database instead. Startup creates the schema.

```sh
npm ci
npm run build
createdb pactora_eval
(
  set -euC
  umask 077
  {
    printf 'DATABASE_URL=postgresql://localhost/pactora_eval\n'
    printf 'APP_URL=http://127.0.0.1:4317\n'
    printf 'SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'SETUP_KEY=%s\n' "$(openssl rand -hex 32)"
  } > .env
)
npm start
```

The sample URL uses local TCP. Adjust authentication in the private file to match the evaluation database. Visit [127.0.0.1:4317](http://127.0.0.1:4317). Choose **Set up workspace** and use the setup key from the private file. Clear that key and restart after onboarding. Keep SECRET and a separate backup of it. The application derives its encryption and evidence keys from it.

Alternatively, follow the [Compose instructions and recovery procedure](docs/OPERATIONS.md). Configuration was checked locally. Starting the container stack remains a release gate.

## Try the workflow

1. Create a document or pick a template. Fill any variables. In Write, use a blank line to separate blocks for reordering. Check the rendered pages after every import or layout change.
2. Add an approver and a different signer. Assign a signature field. Request approval. The PDF freezes here.
3. With mail disabled, use **Open personal link** in a separate private browser session for the reviewer. Treat each link as a credential. Read and approve, then refresh the sender view and choose **Send for signature**.
4. Open the new link as the signer. Review the frozen PDF, fill the fields, enter your signature and explicitly consent. The link is consumed. Refresh the sender view to download the original, signed copy, audit certificate and evidence.
5. Record the counterparty, value, end date and notice period. Open the Agreements calendar, then start a renewal from the completed agreement. It creates a linked draft.

All V2 completions include an installation-signed evidence package. An embedded PDF signature requires an operator-supplied signing key. See [PDF limitations and cryptographic verification](docs/PDF.md). No qualified signature or independent identity service is included.

## Technical guide

- [Baseline and historical branches](docs/BASELINE.md) · [research and design inputs](docs/RESEARCH.md) · [architecture decisions](docs/adr) · [domain terms](GLOSSARY.md)
- [API, signed webhooks and embeds](docs/API.md) · [mailboxes](docs/MAILBOXES.md) · [SSO](docs/SSO.md) · [agreement review](docs/INTELLIGENCE.md)
- [V1 archive import](docs/MIGRATION.md) · [optional hosting adapter](docs/PORTABILITY.md) · [verification guide](docs/TESTING.md) · [milestones](BUILD_PROGRESS.md)
- [MIT licence](LICENSE) · [third-party notices](THIRD_PARTY_NOTICES.md) · [browser notices](public/licenses.txt) · [CycloneDX SBOM](sbom.cdx.json)

The server owns authorisation, transitions and financial calculations. PostgreSQL stores private files, versions, decisions, evidence, activity and queued deliveries in the installation. The browser renders previews locally and never needs a model. Model requests are disabled by default.
