# Key custody and evidence

The application signs an installation receipt. It does not certify the civil identity of the person who supplied a mark. This procedure requires a trusted release and an independent, access-controlled register of fingerprints. Keep the deployment isolated until security and recovery have independent sign-off.

| Material | Purpose | Rotation |
|---|---|---|
| SECRET | HMAC for links, codes, decisions, delivery and routing. Also decrypts unversioned alpha values | Preserve the exact original. Replacement would invalidate outstanding authority and historical checks. Incident response and a reviewed transition are required |
| ENCRYPTION_KEYS | Comma-separated 32-byte hex AES keys, first writes and all can read. GCM authenticates the key header, ciphertext and per-value random nonce | Prepend a new key, retain older keys while their records or backups remain in use |
| EVIDENCE_SEED | Separate 32-byte hex Ed25519 seed for new completion proofs | Preserve the public pin, change the private seed and explicitly trust authorised old pins |
| EVIDENCE_PREVIOUS | Comma-separated historical SHA-256 fingerprints of DER SubjectPublicKeyInfo. Use 64 hex characters per key, no spaces or prefix | Authorises proof verification only. Never derive the list from database rows, evidence packs or an unauthenticated server |
| SEAL_PATH and SEAL_PASSWORD | Optional separate PKCS#12 operator certificate and its password | Follow issuer rules and archive the trust chain and revocation evidence separately |

Generate each secret independently with a cryptographic RNG such as `openssl rand -hex 32`. Use private secret injection, separate access controls, offline escrow and versioned recovery records. Keep credentials out of source control, screenshots, shell history and backups of the database. An application process can access its configured keys. This is software key separation, with no HSM, independent timestamp, public transparency log or remote attestation. Files, agreement details and the database itself still require encrypted storage.

## Pin a key

Before accepting agreement traffic, obtain the expected public key from the trusted operator in a separate channel. The following runs in the trusted built checkout with the installation variables already supplied. It prints public data only. Record the fingerprint, activation date, deployment, release, responsible operator and verification channel in the independent register.

```sh
node --input-type=module -e 'import {verificationMaterial} from "./dist/server/evidence.js"; console.log(verificationMaterial())'
openssl pkey -pubin -in trusted-key.pem -outform DER | openssl dgst -sha256
```

Compare against GET /api/public-key and **Verify files → Evidence key fingerprint**. A compromised server can substitute both the page and its API. For independent file checks obtain the correct pin for the document's signing period from the register and run the trusted verifier offline from the extracted pack. The public key inside the ZIP alone cannot establish trust.

```sh
node /trusted/dist/scripts/verify.js "sha256:$EXPECTED_PIN" proof.json source.pdf final.pdf certificate.pdf
```

The verifier accepts the original trusted PEM argument too. A previous pin trusts signatures made with that key. A self-reported signature date does not exclude forgery after a compromise. Withhold compromised pins, preserve the affected evidence separately and investigate.

## Upgrade and rotate

1. Rehearse with an isolated restore. Stop traffic and all workers. Reconcile outstanding deliveries, take a verified snapshot and preserve the complete old key set separately.
2. For an alpha installation, leave SECRET unchanged. Before setting either new key, use the trusted offline command above with the original SECRET alone and compare the result with your historic trusted PEM. Set EVIDENCE_PREVIOUS to the authenticated old fingerprint for continued verification. Preserve any earlier pins on later rotations. Do not trust a previously unauthenticated key by default.
3. Configure both independent keys. On later rotation, prepend any new AES key to ENCRYPTION_KEYS and replace EVIDENCE_SEED only after recording the old fingerprint in EVIDENCE_PREVIOUS. No historical PDF or proof needs rewriting. All instances must use the same key set.
4. Verify historical and new packages offline, test MFA and queued deliveries in isolation, verify backups, and record the change. Roll back with the matching application, complete key set and a tested pre-change database restore. Older software cannot decrypt new values. Retain all keys for every retained snapshot and revoke or destroy private material only under the approved retention policy.

Fresh local launcher installations create version 2 private configuration with five independent secrets. Existing version 1 installations and a standalone loopback origin with only SECRET retain alpha behaviour for recovery. The launcher never regenerates missing keys. Never expose this mode. Compose and non-loopback origins require both separate keys. Preserve the original private launcher directory before any changes. The launcher has no automated in-place migration of version 1 key material. For managed rotation, use the standalone configuration in [operations](OPERATIONS.md).

## Check a restored installation and re-encrypt protected values

From the matching built checkout supply DATABASE_URL pointing at the isolated target and the correct application secrets and historical pins from escrow. Keep all traffic and workers stopped. The default command uses a repeatable read-only transaction. It never creates schema or dispatches jobs.

```sh
node dist/scripts/reconcile.js
```

This checks application decryption, event chains, routing commitments, decision receipts, completed packages against the configured trust set and stored events through completion, retained source bytes and authenticated source metadata, and archived PDF and file digests. A successful run reports counts. A failure returns nonzero. Keep the target isolated on any failure. A database with no records requiring a particular key cannot demonstrate recovery of that key. Check the independent register, issuer chain and original archive separately. Reconciliation cannot establish a complete historical event set after completion without an independent anchor. It does not contact providers or establish recipient identity or delivery.

After a clean recovery check and verified backup, prepend the new AES key while retaining every previous key in ENCRYPTION_KEYS. To intentionally rewrite stored MFA, pending enrolment, checkout links, mailbox and provider state secrets, confirm the database name. For example, on the offline target named ownvero_sign_restore run the following.

```sh
node dist/scripts/reconcile.js --rewrap ownvero_sign_restore
```

The tool locks encrypted credential tables and refuses to proceed while any job payload remains, including failed deliveries. A job’s existing authentication code includes its ciphertext and recipient grant. Reconcile and drain deliveries on the authorised system before the outage. Never activate mail on a restored test copy or discard evidence to force a rotation. If the queue cannot be drained, retain the old read keys. Rewrapping checks all data and commits only after verification. It leaves the historical documents and signed records unchanged. Repeat the read-only command with just the current AES key to verify the transition, then back up the new state. Preserve historical keys for old snapshots.
