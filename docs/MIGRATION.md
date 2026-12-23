# Importing a completed v1.2 archive

This importer targets the PostgreSQL schema and local object layout of [Ownvero/PACTORA v1.2.0](https://github.com/Ownvero/PACTORA/tree/6a3b00286aa1dad75062e63cc7db8c1e2793c23f). It adds completed records to a separate V2 database. It does not upgrade a live installation. **Keep V1 available.** Active, draft, declined and voided envelopes, standalone templates, platform settings, accounts, authorisations, credentials and integrations require separate migration. A full customer cutover remains blocked.

## Prepare isolated copies

1. Pause writes to the source copy and take a consistent PostgreSQL custom-format dump and matching storage snapshot. Record their hashes, migration version and organisation IDs. Retain existing external verification certificates and audit exports separately. Keep encrypted backups of V1 including original secret material under the customer's control.
2. Restore the dump to a separate isolated database. Use a read-only role with schema access and SELECT on the source tables used by the importer. Restore the corresponding storage root as a private read-only local directory. Rehydrate object storage offline with the original keys if necessary. Preserve case and reject symlinks. Do not point the importer at live customer files.
3. Initialise a separate V2 database and select its workspace and owner. Restrict membership before importing. An imported final document and internal audit certificate can contain personal information available to workspace readers. Test owner permissions and intended visibility first. Prevent application writes and outgoing integrations during reconciliation.
4. Back up the isolated V2 target before applying changes. Use a new file in a private directory. Retain an independently recoverable copy of V2 configuration and encryption keys.

```sh
umask 077
pg_dump --format=custom --file=before-import.dump "$DATABASE_URL"
pg_restore --list before-import.dump > before-import.list
shasum -a 256 before-import.dump
```

## Run and reconcile

Set these environment variables via the secret manager. Avoid including credentials on a command line or in a committed file.

| Variable | Required value |
|---|---|
| V1_URL | Read-only PostgreSQL URL for the restored V1 database |
| V1_STORAGE | Absolute directory containing the restored V1 `orgs/` or `users/` trees |
| V1_ORG | V1 organisation ID |
| DATABASE_URL | Isolated V2 PostgreSQL URL |
| V2_ORG | UUID of the receiving workspace |
| V2_OWNER | UUID of an existing owner in that workspace |

Run the commands from the project root. Keep reports outside the web root. They contain legacy IDs and manifest fingerprints.

```sh
umask 077
node --import tsx scripts/migrate.ts > preview.json
node --import tsx scripts/migrate.ts --apply > import.json
node --import tsx scripts/migrate.ts > reconcile.json
```

The first run stages the import and rolls it back. Check the preview **before** running the second command. The source transaction uses a repeatable read, read-only snapshot. The target uses a separate transaction with a workspace advisory lock. An error aborts the entire batch. A rerun verifies prior records byte for byte and refuses to overwrite differences. The final report should show zero inserted, the imported total under existing, and the same receipt list, file count and event count. Require an explanation for all excluded envelopes or unchained legacy events.

Cross-check counts separately using parameterised queries for each organisation. For example, in psql use `\set org 'the-organisation-id'` with the corresponding source or target ID for that connection.

```sql
-- V1
select status, count(*) from envelopes where organization_id=:'org' group by status;
select count(*) from audit_events a join envelopes e on e.id=a.envelope_id
 where e.organization_id=:'org' and e.status='completed';
-- V2
select count(*), sum(jsonb_array_length(manifest->'events')) as events,
 sum(jsonb_array_length(manifest->'files')) as files
 from legacy_archive where org=:'org';
select count(*) as mismatches from legacy_files f join docs d on f.doc=d.id
 where d.org=:'org' and encode(sha256(f.bytes),'hex')<>f.sha;
```

For a workspace receiving several source organisations, filter archive rows by `manifest->'envelope'->>'organization_id'` as well. Compare each downloaded file's SHA-256 against the prior inventory. Validate previously signed PDFs in an independent reader using the original trusted chain, revocation policy and timestamp evidence. See [PDF verification](PDF.md). The importer cannot establish historical identity, certificate trust, or completeness against an attacker who altered both the original files and source database. Preserve external anchors.

## What is retained

- V2 records use the original source, signed PDF and internal certificate bytes without parsing or re-signing. Creation, update, send and completion times come from the envelope. Mapped terms include dates, notice period, counterparty and exact decimal value. Imported records start on hold with no V2 proof or V2 seal claim.
- The owner-accessible archive manifest retains the original envelope, ordered audit events, page geometry, signer decisions, fields, agreement metadata, linked builder rows, provider revision metadata and public workspace seal certificates. The importer recomputes chained hashes using V1 canonical key ordering and reports older unchained rows separately. Historical events remain in their original format, outside the V2 event chain.
- The archive also stores the recipient certificate when its digest is present, referenced signature images and completed revision files. Objects lacking a pre-existing digest receive a fresh inventory hash. Existing V1 hashes are checked where available. Each object is limited to 128 MiB and each envelope to 256 MiB of source object reads. Budget storage for duplicated primary files.
- Unsupported inputs such as JSON-only evidence, missing digests, missing pages, out-of-range metadata or unavailable object keys stop the batch. Preserve the source unchanged and document each exception. The archive is application-managed. Use separate immutable storage and independently protected receipts when required.

## Rollback

On a failed or interrupted run, disconnect the importer and rerun a preview to identify any committed records. If an applied batch must be reverted, keep writes suspended. Restore the pre-import dump into a **fresh empty** database and verify it before switching the isolated application connection. Keep both the previous target and source untouched until reviewed. Never restore over a live database.

```sh
pg_restore --exit-on-error --single-transaction --no-owner --dbname="$EMPTY_ROLLBACK_URL" before-import.dump
```

## Integration evidence

On 12 December 2026 a PostgreSQL 17.3 fixture database copied from an empty, fully migrated V1 schema and a separate V2 test database exercised one synthetic two-page agreement with four file keys and two chained events. Both final file and certificate contained real CMS signatures from a disposable test key. OpenSSL verified their covered bytes after retrieval. The fixture used generated PDFs, not customer records. The test also checked workspace isolation, a foreign file path, owner validation, draft exclusion, preview rollback, idempotent application, source file and audit tampering, and target byte drift. No live V1 data was modified.

To repeat, provision empty disposable databases named `ownvero_sign_v1_migration_fixture` and `ownvero_sign_migration_test`, with the V1.2 migrations and V2 schema respectively. Set `V1_TEST_URL` and `MIGRATION_TEST_URL` to those isolated databases with fixture write privileges. Run `node --import tsx --test tests/migrate.integration.ts`. The test skips without the first variable and rejects other database names. It uses OpenSSL and removes its generated rows and temporary files.
