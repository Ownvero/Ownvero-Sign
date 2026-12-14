# Rehearsing V1 to V2

**Cutover remains blocked.** Use an authorised, offline copy. Keep V1 online for existing signers and users. The CLI creates a separate, reviewable snapshot and can copy selected records into a restricted V2 workspace. It never issues a signing credential, transfers an active ceremony, signs a document, sends mail, changes access, or retires V1. No customer data was used in the rehearsal.

## Before rehearsal

1. Record source version, organisation, owner and signed authority to use the copy. Take a consistent V1 database and object snapshot. Keep the originals, key escrow and external verification material protected and immutable. Follow [the archive checklist](docs/MIGRATION.md) to prepare fresh databases and a private read-only storage tree. Never point these commands at production. Disable all application writers, background workers and network egress in the rehearsal.
2. Use a read-only source role with SELECT on the 38 relations covered by [the projections](scripts/legacy-inventory.ts). Check unassigned records, global settings, shared identities and V1 migration history separately with the source administrator. The reference is [V1.2.0 at 6a3b0028](https://github.com/Ownvero/PACTORA/tree/6a3b00286aa1dad75062e63cc7db8c1e2793c23f). All 44 SQL migrations were applied in order to a disposable PostgreSQL 17 cluster. Workspace mode checks the resulting table, column and type names. This check cannot authenticate the source, recover deleted rows or verify all constraints.
3. Set V1_URL, V1_STORAGE, V1_ORG, DATABASE_URL, V2_ORG and V2_OWNER through the secret manager as described in the archive checklist. Use a distinct V2 target with a confirmed, active owner. Limit membership to authorised reviewers. A V1 personal draft promoted to the V2 workspace becomes visible to that workspace. Allow the migration role to create four staging tables in public. Keep credentials from the web role and restrict database access to the staged records. Staging data includes personal information.
4. Take an [authenticated encrypted backup](docs/BACKUP.md) of the pre-import V2 target, including its existing schema and records. Record the backup ID, signing pin, application configuration and escrow location separately. Preserve the V1 backup and keys independently. Test a restore into a fresh database before considering a cutover.

## Review the mapping

Without a selection, workspace mode imports eligible **completed** agreements on hold and archives the other records in operator-only staging tables. It does not authorise their use in V2. The original command without `--workspace` is the narrower [completed archive importer](docs/MIGRATION.md).

| Source | Handling |
|---|---|
| Organisations, users, memberships, identity and team metadata | Select one source and one target. Record the mapping and compare the roles. Existing active V2 members may be matched explicitly by ID and matching email. No roles or sessions are issued. Establish identity and membership separately. |
| Signers, copies, approvers, requests, downloads, invitations and provider sessions | Keep authority in V1. Retain the original status, scoped metadata and second hashes of personal link and download hashes. Passwords, MFA seeds, codes, usable grants and provider secrets stay outside staging. |
| Contacts | V1.2 has no separate workspace contacts relation. Choose a signer ID only with permission to add that name and address to shared contacts. |
| Completed agreements | Preserve the original, final, certificate, referenced completed revisions, decisions, ordered events, files and hashes as [documented](docs/MIGRATION.md). Unsupported completed evidence aborts the transaction. |
| Draft, sent, voided and declined envelopes | Preserve source PDF bytes, geometry, fields, related rows, recorded images, available evidence, completed provider revisions and event chain. Signing and in-progress provider state stay with V1. |
| Templates and builder drafts | Stage PDF templates with their original bytes, roles and field coordinates. Stage original builder content including its latest revision number. Only selected unlinked text builders can become editable drafts or templates. Heading, paragraph, list, page break and simple variables are supported. Review the new layout and add recipients and fields afresh. Unsupported selections, including pricing or signature blocks, abort instead of dropping content. |
| Mail, webhooks, integration keys, embed permissions, bulk send and deletion queues | Stage scoped metadata. Reconcile outstanding work with the provider and owner in V1. Reauthorise connectors and replace credentials explicitly. No payload retries, provider state import or deletion jobs run. |
| System history | Verify individual scoped row hashes and contiguous neighbours. Review breaks in the global sequence using the full protected V1 audit log. Verify envelope history separately. |

To request a promotion, set V1_SELECTION to a private JSON file with the reviewed V1 IDs. All three arrays are optional. Change the example IDs before running. Keep the file outside the repository.

```json
{
  "members": [{"source": "v1-user-id", "target": "88fffdbc-ae17-4b58-8eca-d276d0443443"}],
  "contacts": ["v1-signer-id"],
  "builders": ["v1-builder-id"]
}
```

## Preview, stage and reconcile

From the project root after `npm ci`, choose a new private report directory outside the web root and set REPORTS to its path. The preview rolls back its transaction. Check counts, identities, ownership, approvals, originals, all exceptions and both event histories against independent source records. Record the value of `workspace.digest` from the reviewed preview in a trusted ledger. A digest is a freshness check. It cannot identify or authorise a reviewer.

```sh
umask 077
node --import tsx scripts/migrate.ts --workspace > "$REPORTS/preview.json"
```

After review supply that exact value as V1_REVIEWED_SHA256. Reuse the same isolated snapshots, selection and workspace. Changes to the inventoried rows, mapping, files or grant fingerprints invalidate review.

```sh
node --import tsx scripts/migrate.ts --workspace --apply > "$REPORTS/applied.json"
node --import tsx scripts/migrate.ts --workspace > "$REPORTS/checked.json"
```

Require the same workspace digest, completed receipts and zero new inserts on the last run. The top-level excluded count means envelopes outside the completed archive. Check that it matches workspace.staged. Object and unchained counts in the workspace section are additional to the completed archive. V1 template files have no stored digest. Check the new hashes against a trusted storage inventory. Counts refer to scoped projections only. The CLI excludes global app settings, verification challenges, rate limits, platform mail, platform secrets, unassigned accounts and incomplete uploads. Review them separately.

Compare the reports against V1 scoped counts and these V2 queries with psql's org variable set to the target UUID. Keep the target offline during verification. Investigate every discrepancy. An altered or missing existing snapshot is never overwritten.

```sql
select kind,count(*) from legacy_inventory where org=:'org' group by kind;
select kind,count(*) from legacy_promotions where org=:'org' group by kind;
select count(*) as damaged from legacy_objects
where org=:'org' and sha<>encode(sha256(bytes),'hex');
select payload->>'status',count(*) from legacy_inventory
where org=:'org' and kind='envelopes' group by 1;
```

## Rollback and continuity

On any interruption stop the rehearsal and rerun preview with the recorded digest. If the commit landed, the operation checks existing records. Keep a failed target offline. Restore the pre-import backup to a **fresh empty** database with the separately recorded signer and snapshot ID. Compare every public table count and digest, membership, original files, events and outstanding work. Confirm access through the original V1 instance remains available. Keep both targets for review. A new source snapshot needs a fresh rehearsal, with independent approval before any connection or DNS changes.

A synthetic command-line rehearsal backed up the isolated V2 schema fixture, staged one reviewed builder, confirmed one draft and one mapping, then restored into a fresh database. OpenSSL matched the independently computed public key fingerprint. All 21 pre-import fixture table manifests matched. The restored database had one owner, zero drafts and no staging tables. The V1 builder remained. This was a narrower fixture than the full application restore. [Workspace regression](tests/transition.integration.ts) and [signed archive regression](tests/migrate.integration.ts) use the disposable databases from [testing](docs/TESTING.md).

Before retiring any V1 access, reconcile every live request through completion or separately authorised replacement, outstanding downloads, membership, least privilege, queued deliveries, integrations, document visibility and retention with the customer. Confirm recipient continuity, final-state reconciliation after the write freeze, independent evidence validation and an approved rollback window. No customer copy, production cutover, post-cutover dual writes or reverse reconciliation of new V2 signatures has been tested or authorised.
