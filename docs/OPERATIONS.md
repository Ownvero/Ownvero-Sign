# Operating Ownvero Sign V2

Use an isolated installation for evaluation. Keep public ingress and real customer records disabled pending the release review. Ownvero Sign stores documents, evidence, sessions and queued work in PostgreSQL. A persistent Node process serves the web client and API and checks the queue every ten seconds. Document rendering needs the bundled fonts in the application working directory.

## Start an isolated Compose installation

Use a Docker Engine with a current Compose implementation supporting inline config content. The database image builds from PostgreSQL 17 Alpine, drops the unused gosu helper and starts directly as the postgres user. Always use a fresh volume. This version uses rc-database to avoid attaching a previous Debian cluster. Keep old volumes and keys protected and restore logically into an empty target. The application image builds TypeScript and Vite with Node 22.23.4 and runs on distroless Node 24 under UID 1000. The application role owns its dedicated database without being a PostgreSQL superuser. The database has no published host port. The application listens on host loopback port 4317 and has a separate outbound network for optional integrations.

From the repository root, create a new private environment file. The following command refuses to overwrite one. Imported shell variables can take precedence over this file. Use a clean shell for a separate installation.

```sh
(
  set -euC
  umask 077
  {
    for name in POSTGRES_PASSWORD APP_DB_PASSWORD SECRET ENCRYPTION_KEYS EVIDENCE_SEED SETUP_KEY
    do
      value=$(openssl rand -hex 32)
      printf '%s=%s\n' "$name" "$value"
    done
    printf 'APP_URL=http://127.0.0.1:4317\n'
  } > .env
)
docker compose config --quiet
docker compose up --build -d --wait
curl --fail http://127.0.0.1:4317/health
```

Open [the local application](http://127.0.0.1:4317) and create the first workspace using the setup key. Use the exact configured origin. Clear `SETUP_KEY` once provisioned and recreate the app with `docker compose up -d --force-recreate app`. Setup closes after the first workspace, even if the key remains configured. Only setting `ALLOW_MULTIPLE_WORKSPACES=true` explicitly permits further provisioning with the same key. Keep this disabled outside deliberate provisioning. Invitations remain separate.

The PostgreSQL image creates the role and password only when initialising an empty data volume. Editing the file later will not rotate database credentials. Coordinate password changes with the database administrator. Keep `SECRET` stable for links, routing, decisions and alpha compatibility. Use independent `ENCRYPTION_KEYS` and `EVIDENCE_SEED`. [Read the key management guide](KEYS.md) before upgrading, pinning evidence, rotating keys or restoring. Never publish the resolved Compose configuration, logs containing recipient links or unredacted backups.

## Configuration

- `APP_URL` is the exact browser origin without a trailing slash. Outside loopback, terminate TLS on a separately secured reverse proxy and configure an HTTPS origin. Keep the backend private. Test proxy headers, client attribution, request size and rate limits before exposure. Check `GET /health` for database connectivity. It does not test SMTP or signing keys.
- `SMTP_URL` and `MAIL_FROM` together enable email delivery. Use an authenticated TLS mailbox with URL-encoded credentials. A typical URL has the form `smtps://user:password@smtp.example.org:465`. Leave both unset for manual link sharing. Loopback URLs do not work for remote recipients. Test reminders and delivery retries against an isolated mail sink before using live credentials. A successful SMTP submission cannot confirm inbox receipt.
- `WEBHOOK_URL` and `WEBHOOK_SECRET` enable outbound notifications. Use a dedicated HTTPS endpoint and separate random secret. Consumers must check signatures and timestamps and deduplicate delivery IDs.
- `SEAL_PATH` must refer to a readable PKCS#12 file **inside** the application container. Mount a secret from outside the repository using a private Compose override, for example a read-only file at `/run/secrets/operator.p12`. Grant the container's Node user read access to the file. Provide `SEAL_PASSWORD` separately. See [PDF verification](PDF.md). No certificate is bundled.
- Compose uses a named PostgreSQL data volume. Protect the host and encrypted storage, restrict Docker control privileges and use network isolation. The outbound network permits egress. An operator must restrict egress for a private deployment.
- For a standalone long-running Node installation use `npm ci`, `npm run build`, then `npm start` from the repository root. Provide a private `DATABASE_URL`, `SECRET`, `ENCRYPTION_KEYS`, `EVIDENCE_SEED`, `APP_URL` and initial `SETUP_KEY`. The standalone listener defaults to loopback. Apply the same origin and transport controls to externally hosted PostgreSQL. The schema initialiser requires DDL privileges on the application schema.

## Before an RC rehearsal

Never point the candidate at an existing data directory. Review the previous environment, [key upgrade steps](KEYS.md) and every pending link first. Old V2 forms require review and publication again. Earlier active recipients cannot retroactively obtain a recovery key. Test on a separate copy with egress denied and keep the prior installation intact. Use [the V1 guide](../MIGRATION_GUIDE.md) for any predecessor implementation.

### Historical queue compatibility

Drain and reconcile pending deliveries on the previous build before upgrading. Stop traffic and workers, then make a verified backup and protect the corresponding keys. New jobs authenticate encrypted content, destination, job ID, type and document. **Pending jobs created by older builds lack this authentication and the new worker cancels them.** Review delivery history. If necessary, replace links, request fresh codes and reconcile mail, completed copies and webhook deliveries individually. Check overdue tasks and renewal alerts manually. A delivery already submitted cannot be recalled.

Startup checks a fingerprint of the three schema scripts in the database under a transaction lock. Identical builds skip repeated table alterations. Changed schema scripts still need an exclusive maintenance window. The fingerprint does not detect manual database changes. Never edit the marker to bypass an upgrade.

Owners should enrol an authenticator under **Settings → Security & access** and store the eight recovery codes separately. Each recovery code works once alongside the password. Recovery invalidates other sessions. Replace codes with a current password and authenticator. Keep access to the original authenticator until a replacement procedure is agreed. A forgotten password requires an unused recovery code plus the enrolled authenticator. There is no automatic reset for loss of both factors. Transfer requires the owner to reauthenticate and the new owner to have an enrolled authenticator. Suspended accounts lose workspace access. Separately review and revoke any active recipient authority.

## Backup

Use [authenticated encryption and a pinned backup signing key](BACKUP.md). The staging instructions below produce plaintext and require separate protection. A local checksum alone is insufficient.

Use the [authenticated encrypted backup and restore commands](BACKUP.md) for retained snapshots. They call the lower-level PostgreSQL scripts below. Running the shell scripts alone creates a plaintext staging copy with local checksums only.

### PostgreSQL staging

Create a new directory outside the project on encrypted storage for each snapshot. The scripts require PostgreSQL 17 client tools, POSIX shell utilities and either sha256sum or shasum. Supply standard libpq `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` and protected credentials, such as a mode-0600 password file. Set `PGDATABASE` to a database name only. The scripts do not load .env. Use a role with full read access to all application tables.

```sh
umask 077
export PGDATABASE=ownvero_sign
scripts/backup.sh "/private-backups/ownvero-sign-$(date -u +%Y%m%dT%H%M%SZ)"
```

With Compose, run the same backup against the private database network. Replace the host storage path with an existing private directory. The temporary archive is created inside the database container. After verifying the host copy, remove only the transferred archive files from that container under the operator's retention procedures.

```sh
set -eu
umask 077
snapshot="ownvero-sign-$(date -u +%Y%m%dT%H%M%SZ)"
destination="/private-backups/$snapshot"
test ! -e "$destination"
docker compose exec -T db sh -c '
  export PGHOST=127.0.0.1 PGUSER=ownvero_sign PGDATABASE=ownvero_sign PGPASSWORD="$APP_DB_PASSWORD"
  sh /opt/ownvero-sign/backup.sh "$1"
' sh "/tmp/$snapshot"
docker compose cp "db:/tmp/$snapshot" "$destination"
(cd "$destination" && sha256sum -c SHA256SUMS)
```

The backup uses a PostgreSQL exported snapshot shared by pg_dump and the table manifest. For each public table it hashes each row's UTF-8 JSONB text, sorts the hexadecimal hashes, then SHA-256 hashes their concatenation. It records row counts and aggregate hashes without printing document contents. Both scanning and hashing large tables cost CPU, memory and I/O. Monitor long snapshots. Benchmark on representative sizes, set a recovery target, schedule protected copies and test restoration regularly. Store authenticated checksums separately. The dump is private plaintext data and a local checksum cannot detect replacement of both the archive and its checksum list.

Separately preserve deployment configuration, exact release, `SECRET`, operator key and certificate chain, verification anchors and any separate V1 archive. PostgreSQL logical backups do not preserve external secrets or cluster roles.

## Restore and rollback

1. Take the application and delivery workers offline in the isolated recovery environment. Block network egress. Restored jobs, sessions, recovery codes, one-time copy grants and recipient links can become active again. Reconcile and revoke restored credentials before reopening access. Restore only trusted dumps after authenticating their checksums.
2. Provision a fresh empty database with the intended role as owner and the same PostgreSQL major version. Point libpq at that isolated cluster and verify its address. Set `PGUSER` to the application owner. Never target the source or an existing installation.
3. Run the restore with explicit name confirmation. The script refuses a nonempty target, checks file hashes and restores in one transaction without restoring ownership or ACLs. It then matches counts and row digests against the backup. A mismatch after commit requires a new recovery database. Keep the failed one offline for investigation.

```sh
export PGDATABASE=ownvero_sign_restore
scripts/restore.sh /private-backups/SELECTED_SNAPSHOT ownvero_sign_restore
scripts/backup.sh --manifest
```

4. Reapply role grants separately. Restore the matching secrets and verify sampled PDFs, audit chains and detached proofs independently. Review pending deliveries, sessions and expiry before enabling workers. Validate a private login and the health endpoint. For legacy records also follow [migration reconciliation](MIGRATION.md).
5. For upgrades, retain the previous release and verified backup, test the new image on an isolated copy, and run recovery checks before changing traffic. If recovery is required, switch the previous release to the verified clean restore with the corresponding key set. Retain the failed copy for reconciliation. Avoid dropping volumes or overwriting data. Separate approval is required for a production cutover.

## Local verification on 12 December 2026

The following are historical results. See [the RC report](../FINAL_BUILD_REPORT.md) for the tested container and recovery checks.

PostgreSQL 17.3 restored an isolated test database into a previously empty target. All 15 public table counts and digests matched. The snapshot included five documents, three decisions, sixteen audit events, and one completed PDF with certificate and proof. PostgreSQL independently recomputed the stored source and final PDF fingerprints without a mismatch. The compiled application verified its proofs and all sixteen events against the restored copy in a read-only transaction. A changed manifest, existing backup path, mismatched confirmation and second restore to a populated database all failed safely.

A separate production-dependency install with Node 22.23.4 served the compiled client and database health endpoint on loopback and refused anonymous workspace access. Docker Compose 5.8.1 accepted the configuration. The Docker daemon was unavailable, so the actual Linux image, first-start role creation, container health checks and network isolation remain unverified.

## Final schema rehearsal

On application commit 3168130 the updated schema restored into a separate fresh PostgreSQL 17.3 database. All 24 public table counts and digests matched the exported snapshot, including five documents, fourteen revisions, three decisions, one membership change, twenty-five audit events and two completed records. A read-only verification pass checked every event chain and both evidence packages and decision receipts. A second SQL pass found no mismatched original or final PDF hashes. This complements the earlier refusal tests. No production data was present.

A clean archive of the same commit passed npm ci, the production build, development dependency removal and a standalone production-mode launch against another empty database. It served root and health, denied unauthenticated access, provisioned a synthetic workspace and rendered its first PDF. Only loopback ingress was used.

The alpha.2 restore on 12 December 2026 used an isolated PostgreSQL 17.3 database. The exported and restored manifests matched on all 27 public tables. The read-only application check verified six documents, 26 events, three decisions and two completed packages. Both stored PDF hash queries found zero mismatches. The source contained synthetic data only.
