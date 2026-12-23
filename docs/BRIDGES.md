# Versioned document API and local integrations

Build with `npm run build`. The Node SDK, import converters and stdio process run independently of any provider SDK. Keep the operator's service keys on a trusted server. Use separate keys for each application, scope and workspace. Require HTTPS except on a private loopback installation. The application uses its [existing API authorisation and signed webhooks](API.md). Every integration is optional.

| Operation | Minimum service key scope | Behaviour |
|---|---|---|
| GET /api/v1/documents/{id}/status | status | UUID, workflow state, revision, final SHA-256 when complete and local evidence result. A key permits this for any known document ID in its workspace. |
| GET /api/v1/documents | read | Paginated workspace summaries. Filters are q, status, limit and cursor. Reuse the same query and status on subsequent pages. |
| POST /api/v1/documents | draft | Create an editable draft with a required Idempotency-Key. No sending, approval or signing. |

A status key cannot list documents, read titles, see the manuscript or retrieve files. Read and draft keys inherit the status scope. The result `v2-verified` means the installation checked stored file hashes, signed evidence, the local audit chain and decision receipts. It says nothing about legal identity, an external trust provider, a payment or a separate party's acceptance. Independently authenticate [exported evidence](API.md#verify-an-evidence-export) before relying on completion. A V1 archive returns `v1-archive`. Other states return `none`. Do not infer authorisation to sign from a workflow label. A pending expiry job can leave status behind the current deadline. On failure, report status as unknown.

## Node SDK

Import [sdk.ts](../scripts/sdk.ts) from a trusted server or use the compiled module. Save a stable reference per upstream change before creating the draft. The API accepts 8 to 120 letters, digits, dots, underscores or hyphens for that key. Repeat an interrupted request with the same key and content. Investigate a 409 instead of inventing another key. The SDK refuses redirects, limits response sizes and uses a 15 second request deadline.

```js
import { ownvero_sign } from "./dist/scripts/sdk.js";
const client = ownvero_sign(process.env.OWNVERO_SIGN_ORIGIN, process.env.OWNVERO_SIGN_DRAFT_KEY);
const { id } = await client.createDraft(
  { draft: { title: "Maintenance agreement", body: "Review the service schedule." } },
  "operations.work-order-913.revision-4"
);
const current = await client.status(id);
const page = await client.documents({ status: "Draft", limit: 25 });
```

Store the mapping from upstream workspace, record ID and revision to Ownvero Sign UUID in the producer's durable storage. When the [webhook receiver](../scripts/webhook.ts) authenticates an event, reconcile only a known UUID with `client.status(id)` using its mapped workspace credential. Deduplicate deliveries, reread current status after out-of-order events, and keep an unresolved state for failures. Do not send an installation-wide webhook directly to an individual tenant.

## Restricted MCP

Start `node dist/scripts/mcp.js` as a dedicated local process from a trusted MCP client. Supply only its runtime environment and the following values through the client's secret manager.

- OWNVERO_SIGN_ORIGIN is the installation origin without a trailing slash.
- OWNVERO_SIGN_STATUS_KEY is a dedicated status-only credential from Settings. The server rejects a broader key when the tool calls it.
- OWNVERO_SIGN_DOCUMENT_IDS is a comma-separated list of one to 500 approved document UUIDs, without spaces.

The newline-delimited JSON-RPC process supports initialization, ping, tools/list and tools/call over stdio. Its sole tool, `agreement_status`, requires one UUID named `id`. The process enforces the list locally and emits only UUID, workflow state, revision and evidence result. No text, files, financial data, final hash or action tools reach the model. Restrict access to the host, environment and approved IDs. Rotate the key and restart the process when access changes. The local allowlist cannot restrict a stolen service key. Test against the selected client before enabling it.

## Optional handoffs

[handoff.ts](../scripts/handoff.ts) accepts a local object with source, workspace, record, revision and data. It performs no network calls. The producer must authenticate and authorise the upstream record, check its organisation, establish permission to reuse contact data and log a human review. Validate the **rendered document**, routing and amounts in Ownvero Sign before sending. Source status strings and review digests do not authenticate people.

1. Call `prepareHandoff(input)` and present its draft and digest to the reviewer. Retain the approved digest separately.
2. Recreate the plan from the same revision. Pass the approved value to `plan.accept(reviewedDigest)`. A changed proposal fails.
3. Supply that return value and `plan.idempotencyKey` to `client.createDraft`. Record the returned UUID and verify it with the status API. Review, approve and send through ordinary workspace controls.

Source review on 14 December 2026 informed the following mappings. No upstream application code, credentials, private files or real records are included. No end-to-end live provider connection was exercised.

| Source | Mapping and limits |
|---|---|
| [Ownvero CRM](https://github.com/Ownvero/Ownvero-CRM/blob/0e6318a6498879cbf0eb2730e0ab1d1a0958f207/src/contracts/crm.ts) and [quotations](https://github.com/Ownvero/Ownvero-CRM/blob/0e6318a6498879cbf0eb2730e0ab1d1a0958f207/src/contracts/revenue.ts) | Select an unexpired draft quote with matching record ID, named contact, company and optional deal reference. A compatible quote uses GBP, USD, EUR, CAD, AUD or INR, integer quantities and percentages, one-time, monthly or annual lines and no deposit. The converter checks every line and total in minor units. Pricing or rounding differences stop conversion. |
| Ownvero Leads | Accept an authorised project export row with an accepted named person, company and single named work address. Ignore inferred email and unreviewed alternatives. The draft still requires a body, authority check and recipient review. |
| Business-Core and Ownvero Automate | Approval and task boundaries were inspected. Use an explicitly mapped proposal with title, body, kind, company and approver containing name and email. This is an Ownvero Sign input contract. The caller supplies a reviewed export. An approver is proposed, with no external authority imported. No worker receives a routing or action key. |

[Examples and conversion tests](../tests/handoff.test.ts) · [HTTP, verification and stdio tests](../tests/api-v1.integration.ts)
