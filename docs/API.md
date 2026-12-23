# Integration guide

## Service API

Create a service key as workspace owner in Settings. Store it in a secret manager. Requests use `Authorization: Bearer <key>` over HTTPS. An owner can revoke an individual key or all of their keys in Settings. A read key can retrieve private agreement contents across that workspace. Draft scope adds creation. Neither scope can route, send, make a decision, read recipient links, administer users or retrieve attachments. Send JSON from a server. Browser writes must carry the installation origin and use application sessions for interactive actions.

| Method and path | Returns | Scope |
|---|---|---|
| GET /health | Database reachability as JSON | Public |
| GET /api/public-key | Ed25519 publicKey (PEM), fingerprint (SHA-256 of SPKI DER) and previous (trusted historical fingerprints) | Public |
| GET /api/workspace?q=term | Matching documents, recent workspace events and tasks. Up to 150 events, query up to 150 characters | read |
| GET /api/documents/{id} | Draft, status, fingerprints, versions, events and delivery history. Use ?revision=N to substitute historical draft content | read |
| GET /api/documents/{id}/file/final | Completed PDF | read |
| GET /api/documents/{id}/file/certificate | Audit certificate PDF | read |
| GET /api/documents/{id}/file/proof | V2 signed JSON evidence | read |
| POST /api/documents | Object with new document id | draft |

Create with JSON containing `draft` and optional parent document UUID `parent`. See [shared schema](../shared/model.ts). Send a unique **Idempotency-Key** of 8 to 120 letters, digits, dots, underscores or hyphens. An identical retry with the same workspace and key returns the same id. Changed content returns 409. The key is optional. Missing keys cause new documents on retries.

```json
{
  "draft": {
    "title": "Studio agreement",
    "body": "## Services\nDeliver the identity on {{date}}.",
    "variables": {"date": "2030-01-15"},
    "parties": [
      {"name":"Sam Example","email":"sam@example.org","order":1,"role":"signer","otp":false}
    ]
  }
}
```

Draft defaults include a 30-day lifetime on routing, no reminder, GBP and no fields. Requests have a 22 MB ceiling, with 32 KB limits for onboarding, sign-in, account management and several integration routes. The application rejects compressed JSON. JSON failures use an error string. Check 400 for input, 401 for authentication, 403 for scope, 404 for inaccessible or unavailable content, 409 for conflict or integrity problems, 413 for size and 429 for throttling. Retry only transient failures with backoff and a stable create key. Verify the resulting state after an interrupted response.

## Browser security and handoff

GET /api/bootstrap returns a setup boolean. GET /api/security requires a signed-in member and returns session identifiers, a recovery-code count and role-specific access metadata. Session management uses POST /api/settings/end-session. Only owners can use withdraw and drop-key under the same settings path. All three accept an id from the corresponding list. Identifiers convey no authentication authority.

Every new signing request requires a client-computed SHA-256 of the PDF presented for review. Use lowercase hexadecimal in `reviewed`. Missing or malformed input returns 400. A different digest returns 409 with no partial issuance. The digest establishes byte equality, not proof that anyone read the document. These writes require an interactive editing session. Service keys remain unable to send.

| Action under /api | Required review |
|---|---|
| POST documents/{id}/route | Hash the PDF returned by POST preview with the exact saved draft. Send revision, reviewed and optional codes. |
| POST documents/{id}/send | After approval, hash GET documents/{id}/file/source. Send reviewed. |
| POST documents/{id}/batch | POST documents/{id}/distribution-preview with revision and person (name and email) for each intended recipient. Send revision, a fresh UUID key, recipients and an ordered array of reviewed hashes. Reuse the same key only to retry an identical batch. |
| POST documents/{id}/form | POST documents/{id}/distribution-preview with revision and no person. Review the public sample and authorise the visitor’s name to fill `{{client}}`. Send revision and reviewed. A keyed commitment covers the saved revision, publication nonce, draft and sample hash. |
| POST public/start | POST public/preview with token, UUID key, name and email. Review that personalised PDF. Repeat those inputs plus reviewed. The recipient’s copy is re-rendered and checked in the same transaction as issuance. |

**Upgrade**. Reusable forms published before this check lack a publication commitment. Before upgrading, identify these forms and arrange for an editor to review, republish and redistribute each link. They fail closed. Individually issued requests are separate. A public form exposes the personalised preview to anyone with the form link before any email challenge. Use it only for material intended to be public.

When POST /api/recipient/act completes the agreement, the response includes a download ticket and fingerprint. POST /api/recipient/copy with the ticket in the JSON body redeems it exactly once for the final PDF. The server keeps a digest of this random credential and checks the ten-minute deadline on redemption. Spent and expired tickets return 410. Never add tickets to URLs, browser storage or logs. Delivery by email relies on the configured mail service. The independent retrieval key described below works for every recorded approver, witness and signer.

## Verify an evidence export

As an authorised member download Original, Signed PDF, Certificate and Evidence. Obtain the public key from a trusted administrator and authenticate its fingerprint separately before relying on any export. Downloading both evidence and its key from a compromised installation provides no independent trust. Store the public key as PEM. After building, the file checker runs offline with Node alone.

```sh
node dist/scripts/verify.js trusted-key.pem proof.json source.pdf final.pdf certificate.pdf
```

An [independently authenticated fingerprint](KEYS.md) in `sha256:HEX` format can replace the trusted-key.pem argument. The checker rejects a different key, invalid signature, changed file, broken event sequence or completion pointing at another hash. It checks the events through completion. Subsequent tasks, terms and renewal events are outside this proof. Independently verify any embedded PDF signatures as described in [PDF.md](PDF.md).

## Outbound webhooks

The operator can set one HTTPS WEBHOOK_URL and a separate random WEBHOOK_SECRET of at least 32 characters. The endpoint receives events from **all** workspaces. It must be trusted for every tenant. Each sent or completed transition queues one notification with document UUID, event name and ISO time. The receiver must tolerate out-of-order notifications. A successful 2xx acknowledges receipt. A failure schedules a retry after 1, 2, 4, 8 and 16 minutes. A worker can reclaim an interrupted delivery after a three-minute lease.

The POST body is the original UTF-8 JSON. Preserve the raw bytes. The headers are ownvero-sign-id (stable job UUID), ownvero-sign-time (Unix seconds per attempt) and ownvero-sign-signature (hex HMAC-SHA256 of the id, a dot, the time, a dot and the raw body). Reject unknown secrets, malformed values, invalid signatures and timestamps more than five minutes away. Compare in constant time before parsing. Keep the receiver clock synchronised.

The [receiver helper](../scripts/webhook.ts) uses pg and Zod. Provision this table in the receiver's own database.

```sql
create table ownvero_sign_inbox (
  delivery uuid primary key,
  event jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
```

Call `receiveWebhook(client, secret, request.headers, rawBody)` with the raw Buffer. Return 204 only after durable commit, including for an already accepted id. Process new inbox rows transactionally and make external actions idempotent. Keep delivery IDs across the retry and replay window. Tests used actual PostgreSQL persistence and a local HTTP transport fixture.

## Embedded signing

Set EMBED_ORIGIN to one trusted HTTPS origin with no trailing slash. Only /embed permits that frame ancestor. Keep the host free from third-party scripts and URL logging. An operator with access to an active personal link can replace the path / with /embed while preserving its fragment, resulting in `https://installation.example/embed#/sign/<credential>`. Use an iframe with a descriptive title and a no-referrer policy. The fragment carries personal signing authority. Never reuse it between people. The standard sign page, one-time use, access codes, expiry and consent checks still apply. No general-purpose API for minting signing links is exposed. Real external host behaviour needs validation.

## Signing policy

Choose the policy in **Recipients** before locking. An operator may set a comma-separated allowlist such as `SIGNING_POLICIES=email,member` on every application instance. If unset, all options are available. Unknown or empty values block new issuance. The server checks the allowlist at routing, form publication and approved release. Restricting it does not change already-issued personal grants. Void any earlier requests that no longer meet policy.

| Draft assurance | Requirements and link custody |
|---|---|
| `handoff` (also used for older drafts without a policy) | The owner and document creator with editing access can retrieve active links. Enable individual email or access codes as needed. |
| `access` | Manual handoff with a separate code for each decision. Communicate each code through a different channel. Send individual requests. |
| `email` | Mail delivery and a code sent to the same mailbox for each decision. The workspace and public form response never return the signing URL. This checks mailbox access only. |
| `member` | Personal links are delivered only by mail. Every decision requires an active member in the same workspace, an enrolled authenticator and a fresh six-digit TOTP. No public forms. |

The access method appears in the signed history. Private delivery still relies on mailbox security and the operator. Administrators with infrastructure or mail transport access may be able to inspect messages. None of these policies verifies real-world identity.

For the member policy, `recipient/challenge` indicates `authenticator`. Send a fresh code as `authenticator` to `recipient/open` with the other required challenges. Pass the returned `factor` with the original credentials on subsequent actions, including reading the PDF. It is bound to the current signing link, enrolled factor, member and frozen commitment, and expires after ten minutes. A workspace session or a previously consumed TOTP cannot substitute. Reopen the signing link with a fresh code after expiry. Six failed attempts require a replacement link.


## Participant receipts and download recovery

**Keep the retrieval key private.** It is a bearer credential for the participant’s signed decision receipt and the final PDF. It cannot approve or sign a document. The PDF will include agreement content and the other participants’ signatures. Avoid shared computers and shared download folders.

The signing page offers **Protect against an interrupted connection**. Save the key before submitting or from the success page. After a lost response, use **Check an interrupted submission** on the same page or open the installation’s `/#/receipt` address and select the saved file. The key is sent only to the originating installation in a JSON request. It does not appear in a URL or browser storage. If both the key and the original page are lost, contact the sender for a completed copy. No keys are issued retroactively.

1. `POST /api/recipient/open` offers a random `retrieval` value bound to the active link. Pass it in `recipient/act` to activate it in the same transaction as the decision. A successful response includes the activated key. Older clients that omit this field receive a fresh key with the response. Only the submitted or newly issued key works.
2. `POST /api/recipient/receipt` with `{ "retrieval": "..." }` returns a personalised Ed25519-signed JSON receipt. It records the decision and consent. A pending receipt has no completed file hash. Retrieve a new receipt once everyone has signed.
3. `POST /api/recipient/retrieve` takes the same JSON and returns the completed PDF. A pending request returns 409. Retry interrupted downloads using the same key and compare the bytes with the signed final digest.
4. Keys stop working on expiry, void or decline. After completion, access lasts for up to 30 days. Member-policy retrieval also requires an active enrolled member record. Suspended accounts cannot retrieve while suspended. The server stores a hash and a keyed binding to the participant, frozen commitment, decision time and exact consent wording.

Verify the signed receipt offline using a separately authenticated Ed25519 public key or its SHA-256 SPKI fingerprint. Include the signed PDF to check its digest against the receipt. The installation signature attests to the recorded decision. It does not provide independent identity assurance or a trusted timestamp.

```sh
node dist/scripts/verify.js --receipt trusted-key.pem ownvero-sign-receipt.json signed-agreement.pdf
```
## Paged document catalogue

Use `GET /api/v1/documents` with a valid workspace session or a service key with read or draft scope. Status-only credentials cannot list the workspace. The result contains `documents` and `nextCursor`. Each row exposes id, title, status, revision, updated, owner name and terms. These are private business records. The projection omits document bodies, audit histories, signing credentials and PDF bytes.

| Query | Accepted value |
|---|---|
| q | Up to 150 characters. PostgreSQL simple full-text matching requires all words in title or body. This endpoint does not perform substring or metadata searches. |
| status | Exact document status. Omit to include all statuses. |
| limit | 1 through 100. Default 50. |
| cursor | The last response’s nextCursor, with unchanged q and status. A null nextCursor marks the end. |

Pages sort by the exact PostgreSQL update timestamp and document UUID in descending order. A signed cursor binds the workspace, search and status. An invalid cursor returns 400. Every request rechecks current access. Concurrent updates can move records across pages. Refresh from the first page to reconcile changes. Use the snapshot backup route for a consistent historical export.

## Scheduled delivery

Select private email delivery or member authentication and enter a local date and time in **Recipients**. Review the local and UTC times before locking. API drafts take an optional UTC ISO date-time in `deliverAt`, up to 365 days ahead. Leave it out for immediate delivery. Scheduling is available on individual and batch requests. Clear the schedule before publishing a reusable form.

The reviewed version and routing are frozen immediately. No recipient credential exists in the **Scheduled** state. Void the request to cancel delivery, then duplicate and review a new draft if needed. The expiry window counts from the planned first delivery. If there are approvers, the first delivery goes to them. The sender still releases the approved PDF separately.

Workers select up to ten due requests per pass with row locks, verify the frozen bytes, authenticated schedule, sender permissions, signing policy and mail availability, then activate recipients and enqueue the messages together. A failed authority check voids the request. An expired request is never released. Keep a worker running and monitor the delivery history. The scheduled time is the earliest opportunity for release. Mail retries or worker downtime can delay delivery. A message already submitted to a provider cannot be recalled.
