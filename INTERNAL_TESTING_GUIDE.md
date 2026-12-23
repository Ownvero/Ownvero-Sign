# Internal testing · Ownvero Sign 2.0.0-rc.1

Use a fresh isolated installation, fictional identities and synthetic documents. Keep production data, real recipients, live integrations and public access out of the trial. Read [release status](RELEASE_STATUS.md) first. The source packages and the Linux AMD64 image pair are engineering artefacts. They carry no independent approval or publisher signature.

## Check the package

Verify the archive hash against a separately obtained copy of the accompanying SHA256SUMS. On Linux run `sha256sum -c SHA256SUMS` alongside the downloaded archives or check the relevant line manually. On macOS use `shasum -a 256` and on PowerShell use `Get-FileHash -Algorithm SHA256`. Extract **one** source archive into a new private directory outside cloud sync. From that directory, `sha256sum -c SHA256SUMS` checks the unpacked source. The inner list excludes itself. A checksum cannot prove who supplied it.

## Start a fresh installation

**Linux AMD64 or Mac with local tools.** Install Node 22.22 or newer with npm and PostgreSQL 17 server tools. On Linux install bubblewrap and util-linux and check user namespace support. From an interactive terminal in the source directory run `npm run local`. The Mac entry point is **Start Ownvero Sign.command**. Wait for the URL and first-run code. Keep the terminal open. The first run downloads locked packages. Press Ctrl+C once to stop both services. Run the same command to resume. See the [local guide](docs/LOCAL.md) for private storage, port conflicts and recovery. Mac decoding has weaker isolation.

**Linux AMD64 with prebuilt images.** Use a current Docker Engine, Compose with inline config support, and Node for the one-time key generator. Check that the local tags `ownvero_sign:rc1` and `ownvero-sign-postgres:17-rc1` are free before loading. Keep the image archive next to the extracted source directory. On a new machine with no previous installation run the following from that directory.

```sh
docker load -i ../Ownvero-Sign-2.0.0-rc.1-linux-amd64-images.tar.gz
node scripts/init-compose.mjs
docker compose -f compose.yaml -f compose.prebuilt.yaml config --quiet
docker compose -f compose.yaml -f compose.prebuilt.yaml up --no-build --pull never -d --wait
docker compose -f compose.yaml -f compose.prebuilt.yaml ps
curl --fail http://127.0.0.1:4317/health
```

**Compose built from source.** On a fresh host, run `node scripts/init-compose.mjs` and `docker compose up --build -d --wait` instead. This requires registry access. The two application services share code. PostgreSQL builds separately. The installer refuses to replace .env. For a key setup path using OpenSSL instead of Node, see [operations](docs/OPERATIONS.md).

**Windows or ARM64 evaluation.** These routes require target validation. For Windows use Docker Desktop with Linux containers and the WSL2 backend. Keep source and secrets under the private Linux home directory, install Node in WSL and run the matching Compose commands there. Use the prebuilt archive only for AMD64. ARM64 requires a source build, supported native packages and qualification on real hardware. A platform manifest does not verify execution.

**Provisioning.** Open [the local application](http://127.0.0.1:4317) with the exact origin. Use the code from the local terminal or read SETUP_KEY privately from the Compose .env. Create one workspace owner, enrol an authenticator and keep recovery codes offline. For Compose, clear SETUP_KEY and recreate the app using the same Compose files with `up -d --no-build --force-recreate app`. Keep ALLOW_MULTIPLE_WORKSPACES false. Preserve the remaining keys with restricted access. Pin the evidence key through an independent trusted channel using [key custody](docs/KEYS.md). Inspect any host warnings about resource controls. The parser must have no external network interface. Use only synthetic uploads even if the platform reports healthy.

## Acceptance session

Use one persistent owner profile and separate private profiles for the reviewer and recipients. Treat every link, receipt key and setup code as a credential. Use [the three demonstration companies](docs/DEMO.md) and record build, operating system, browser, viewport and elapsed times.

1. Time the guided services flow from **Guide me through it** to a frozen personal link. Inspect each page, amount and field first. Count human review time. Record errors and assistance needed. The two-minute target still needs human trials.
2. Try a contract request and a second staff account. Create a draft, change a table in the visual editor, name the version and refresh. Try undo and redo, change the theme and compare the PDF. Edit concurrently in another tab and verify a stale save cannot overwrite the newer revision.
3. Share one passage in a guest discussion. Have the guest suggest wording and comment. Verify the guest cannot access the repository. Review the proposal, apply the intended edit and request independent approval. Check that changed content requires fresh review. Exercise the [policy walkthrough](docs/LIFECYCLE.md).
4. Sign using the manual handoff policy on this isolated host. Open links in separate browser sessions. Check order, progress, consent, decline and replay denial. Save the private retrieval key before submitting. Reopen the receipt page, retry the download and compare hashes using [the verifier](docs/API.md#participant-receipts-and-download-recovery). A new test run is needed for each terminal decision.
5. Check obligations, notice dates and assigned actions in Calendar. Create a linked renewal, inspect the timeline and archive through the bulk review. The earlier signed evidence must remain unchanged.
6. Compare the Larch quotation with optional lines excluded and included. Inspect recurring and one-time totals and review the final selection. Verify that signature alone leaves payment unconfirmed. Do not use a live payment account.
7. Import a disposable PDF, a DOCX and a picture. Download the original bytes and compare hashes. Test a protected fixture and expect original-only handling where detected. Check selectable figure descriptions and inspect each print page before routing. Try Intelligence with a known clause and an unrelated question. Inspect every cited passage and flag omissions.
8. Repeat on actual touch devices through an approved isolated TLS test network once available. Check keyboard-only navigation, zoom, contrast, screen-reader output, link expiry, orientation changes and recovery after disconnecting. Do not expose the loopback test server to do this.

## Operate and recover

Keep the same Compose file arguments throughout a prebuilt session. Inspect `ps`, the health response and restricted service logs. Redact identifiers, credentials and document text before filing a defect. A healthy service cannot attest to provider acceptance or prove that cgroups are effective. Follow the [backup guide](docs/BACKUP.md) for an encrypted snapshot and a restore into an empty isolated database. Reconcile with the matching keys. Do not resume restored deliveries until separately reviewed.

Stop Compose using `docker compose -f compose.yaml -f compose.prebuilt.yaml down` for the prebuilt route or `docker compose down` for source builds. Leave volumes intact. For an upgrade, rehearse with a separate project, new volume, matching keys and a logical restore. Never attach a Debian data directory to the Alpine image. For rollback use the previous application, protected configuration and its matching verified pre-upgrade snapshot with workers offline. For removal, stop services and retain or securely dispose of only this test installation's private folder, volumes, images and backups under the approved retention policy. Do not remove shared databases or run a global cleanup.

See [test commands](docs/TESTING.md), [known defects](DEFECT_REGISTER.md) and [migration rehearsal](MIGRATION_GUIDE.md). Report each failure with a synthetic reproduction, expected and actual result, and redacted evidence. Keep the affected gate open until a reviewer can repeat the check.
