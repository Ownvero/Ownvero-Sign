# Encrypted backup and recovery

Use an isolated trusted POSIX operator host with the matching checkout, Node 22.22 or later, PostgreSQL 17 clients and the [ordinary backup prerequisites](OPERATIONS.md#postgresql-staging). Keep the application and mail workers offline during recovery. A database dump can execute SQL supplied by the source. Only restore a trusted snapshot on an isolated server with egress blocked. Use a clean shell and protect logs.

The backup utility runs outside the web process. It uses libpq connection settings, without reading the application environment file. Configure PGHOST, PGPORT, PGUSER, PGDATABASE and a protected password file for the correct isolated cluster. Use a private directory on an encrypted volume as TMPDIR. Plaintext exists temporarily while pg_dump and pg_restore run. The tool removes its own staging directory on normal exit and caught failures. Inspect for leftover ownvero-sign-private-* directories after a crash or power loss. Deletion cannot guarantee disk erasure.

## Keys and snapshot

Choose private paths outside this repository. Create the parent directories first. Use separate storage and controls for keys and retained archives. Run generation once for each key generation.

```sh
umask 077
export TMPDIR=/protected/staging
node scripts/vault.mjs generate /protected/keys/generation-1
openssl pkey -pubin -in /protected/keys/generation-1/signer.pem -outform DER | openssl dgst -sha256
```

Verify the **signer** value against OpenSSL and record the 64 hexadecimal digits in an independent register. Keep the decryption key `backup.key` and the Ed25519 backup signing key `signing.key` in protected escrow. Keep them separate from the application keys, PDF certificate, database and archives. Private files must be regular, unlinked from any other filename, owned by the operator and have no group or world permissions. Never supply these private values on the command line. Restrict the backup host, which needs both keys. The restore host only needs the decryption key and the two independently recorded values.

```sh
export PGDATABASE=ownvero_sign
node scripts/vault.mjs backup /protected/keys/generation-1 /retained/snapshot-001
```

On success the tool returns JSON with **snapshot** and **signer**. Compare the signer to the registered pin. Record the snapshot identifier, release commit, original database, key generation, operator, time and deployment in a separate protected ledger. Transport and retain the entire output directory. Never accept an identifier or pin supplied only by the archive. Rotate by generating a new directory and recording a new signing pin. Rehearse recovery with every generation and keep the old escrow for its full retention period.

## Restore and verify

Select a fresh empty database on a different isolated target. Supply PGHOST, PGPORT, PGUSER and credentials for that target. Retrieve SIGNER and SNAPSHOT from the trusted ledger and backup.key from escrow. Give the destination database name twice to confirm it.

```sh
export PGDATABASE=ownvero_sign_restore
node scripts/vault.mjs restore /retained/snapshot-001 /protected/recovery/backup.key "$SIGNER" "$SNAPSHOT" ownvero_sign_restore
```

The verifier checks the exact receipt digest, independently pinned Ed25519 public key, signature, all encrypted files, GCM authentication tags, lengths, hashes and expected plaintext checksums before invoking the restore script. This prevents silently substituting even a valid snapshot from a different date. Restoration refuses nonempty databases and uses one PostgreSQL transaction. After commit, every public table must match the source snapshot's row count and digest. Keep any failed database offline and investigate. Reconcile privileges, identity sequences, operator configuration, [application keys and historical pins](KEYS.md), receipts and pending deliveries separately. A matching manifest reproduces prior damage too. Follow [restore and rollback](OPERATIONS.md#restore-and-rollback) before resuming service.

For a trusted Compose staging transfer, immediately protect the fresh [PostgreSQL staging copy](OPERATIONS.md#postgresql-staging) on the operator host. Only use seal on a source you already trust. It cannot establish the provenance of an old unauthenticated dump. The unseal operation for private container transfers leaves plaintext in its new output directory.

```sh
node scripts/vault.mjs seal /protected/staging/source /protected/keys/generation-1 /retained/snapshot-002
node scripts/vault.mjs unseal /retained/snapshot-002 /protected/recovery/backup.key "$SIGNER" "$SNAPSHOT" /protected/staging/recovery
```

Use the new snapshot identifier for that archive. Transfer recovery only to the isolated database container and invoke its restore.sh with the explicit target name. Secure staging files under the operator’s retention policy. The container transport needs separate target-platform verification.

## Format and assurance limits

The version 1 receipt signs the UTF-8 payload with Ed25519. The signer fingerprint is SHA-256 of DER SubjectPublicKeyInfo. The snapshot ID is SHA-256 of the entire receipt. Each archive has a fresh 32-byte salt. HKDF-SHA-256 derives a distinct AES-256-GCM key for each fixed filename. Each frame covers at most 1 MiB and has a 16-byte tag. Its 96-bit nonce encodes a unique frame number under the file key. Associated data binds format, name, total plaintext length and frame number. The signed inventory binds all ciphertext hashes. File sizes and creation time remain visible. Independent cryptographic review, trusted time, storage immutability, actual disaster recovery objectives and restoration of cluster roles or external configuration remain operator responsibilities.
