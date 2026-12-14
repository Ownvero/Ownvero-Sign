import { createHash } from "node:crypto";
import type pg from "pg";
import { sha } from "../server/db.js";
import { sorted } from "./legacy-source.js";

// Fixed projections only. IDs and times allow an operator to reconcile grants.
// A second digest detects rotation without exporting a usable hash or code.
const memberIds =
  "select user_id from organization_memberships where organization_id=$1";
const envelopeIds = "select id from envelopes where organization_id=$1";
const queries: Record<string, string> = {
  organizations: `select id,slug,name,brand_color,logo_content_type,logo_data,logo_hash,terms_url,privacy_url,support_address,
    sender_address,signup_mode,allowed_email_domains,invitation_allowed_domains,consent_disclosure,retention_days,
    part11_mode,require_two_factor,session_idle_minutes,session_max_hours,created_at,updated_at from organizations where id=$1`,
  organization_memberships:
    "select organization_id,user_id,role,joined_at,updated_at,identity_verified_at from organization_memberships where organization_id=$1",
  users: `select id,name,email,"emailVerified","twoFactorEnabled",signing_locked_at from "user" where id in (${memberIds})`,
  accounts: `select "userId","providerId","createdAt","updatedAt" from account where "userId" in (${memberIds})`,
  account_closure_requests: `select user_id,requested_at,purge_after_at from account_closure_requests where user_id in (${memberIds})`,
  sessions: `select "userId","expiresAt","createdAt" from session where active_organization_id=$1`,
  factors: `select "userId",verified from "twoFactor" where "userId" in (${memberIds})`,
  teams:
    "select id,name,created_at,updated_at from teams where organization_id=$1",
  team_members:
    "select team_id,user_id,added_at from team_members where organization_id=$1",
  user_onboarding:
    "select user_id,dismissed_at,updated_at from user_onboarding where organization_id=$1",
  workspace_invitations:
    "select id,email,role,invited_by_user_id,created_at,expires_at,accepted_at,accepted_user_id,revoked_at from workspace_invitations where organization_id=$1",
  templates:
    "select id,user_id,name,source_pdf_key,source_pdf_filename,source_pdf_size_bytes,page_count,roles,fields,created_at,updated_at from templates where organization_id=$1",
  builder_documents:
    "select id,user_id,title,content,is_template,envelope_id,revision,created_at,updated_at from builder_documents where organization_id=$1",
  envelopes: "select * from envelopes where organization_id=$1",
  envelope_pages: `select * from envelope_pages where envelope_id in (${envelopeIds})`,
  fields: `select * from fields where envelope_id in (${envelopeIds})`,
  audit_events: `select * from audit_events where envelope_id in (${envelopeIds})`,
  system_audit_events:
    "select * from system_audit_events where organization_id=$1",
  signers: `select id,envelope_id,name,email,sign_order,role,signing_step,status,turn_started_at,last_notified_at,last_nudged_at,
    consented_at,signed_at,declined_at,decline_reason,signature_meaning,created_at,updated_at,signing_token_expires_at,
    encode(sha256(convert_to(signing_token_hash,'UTF8')),'hex') as link_fingerprint,
    access_code_hash is not null as access_code_required,require_email_code,embed_origin,embed_link_opened_at,api_ref
    from signers where envelope_id in (${envelopeIds})`,
  recipient_download_tokens: `select envelope_id,signer_id,file_type,expires_at,created_at,encode(sha256(convert_to(token_hash,'UTF8')),'hex') as grant_fingerprint
    from recipient_download_tokens where envelope_id in (${envelopeIds})`,
  provider_signing_sessions: `select id,envelope_id,signer_id,provider,level,state,base_sha256,revision_key,content_digest,submitted_at,created_at,expires_at,completed_at
    from provider_signing_sessions where envelope_id in (${envelopeIds})`,
  agreement_records: "select * from agreement_records where organization_id=$1",
  seal_keys:
    "select id,certificate_pem,created_at,retired_at from seal_keys where organization_id=$1",
  bulk_send_batches:
    "select id,user_id,template_id,request_fingerprint,claimed_at,created_at from bulk_send_batches where organization_id=$1",
  bulk_send_batch_rows:
    "select batch_id,row_number,status,envelope_id,reason from bulk_send_batch_rows where batch_id in (select id from bulk_send_batches where organization_id=$1)",
  scheduled_envelope_deletions:
    "select * from scheduled_envelope_deletions where organization_id=$1",
  pending_file_deletions:
    "select storage_key,envelope_id,queued_at,last_tried_at from pending_file_deletions where organization_id=$1",
  api_keys:
    "select id,user_id,name,scope,created_at,last_used_at,expires_at,revoked_at from api_keys where organization_id=$1",
  api_idempotency:
    "select api_key_id,request_hash,status_code,created_at,resource_id from api_idempotency where api_key_id in (select id from api_keys where organization_id=$1)",
  embed_allowed_origins:
    "select origin,created_by,created_at from embed_allowed_origins where organization_id=$1",
  webhook_endpoints:
    "select id,events,enabled,created_at,updated_at,encode(sha256(convert_to(url,'UTF8')),'hex') as url_fingerprint from webhook_endpoints where organization_id=$1",
  webhook_deliveries:
    "select id,endpoint_id,event_type,envelope_id,audit_event_id,signer_id,status,attempts,last_status_code,created_at,delivered_at,updated_at from webhook_deliveries where organization_id=$1",
  email_accounts:
    "select id,scope,owner_user_id,provider,preset_id,email_address,status,is_default,shared_with,created_at,updated_at from email_accounts where organization_id=$1",
  email_account_teams:
    "select account_id,team_id from email_account_teams where organization_id=$1",
  email_account_preferences:
    "select user_id,account_id,updated_at from email_account_preferences where organization_id=$1",
  email_oauth_states:
    "select user_id,preset_id,scope,reconnect_account_id,created_at,expires_at,consumed_at from email_oauth_states where organization_id=$1",
  email_templates:
    "select kind,subject,intro,updated_at from email_templates where organization_id=$1",
  email_deliveries:
    "select id,stream,account_id,provider,template,envelope_id,sender_user_id,status,attempts,created_at,updated_at,sent_at from email_deliveries where organization_id=$1",
};

// The V1 system log is installation-wide. Verify each scoped row and adjacent
// links. Never query a foreign event to bridge an intervening sequence gap.
function verifySystemEvent(row: pg.QueryResultRow) {
  const fields = {
    actorEmail: row.actor_email,
    actorUserId: row.actor_user_id,
    createdAt: Number(row.created_at),
    event: row.event,
    id: row.id,
    ipAddress: row.ip_address,
    metadata: row.metadata,
    sequence: row.sequence,
    targetUserId: row.target_user_id,
    userAgent: row.user_agent,
  };
  if (
    sha(`${row.prev_hash ?? ""}\n${sorted(fields)}`) !== row.row_hash ||
    (row.sequence === 1 && row.prev_hash !== null) ||
    (row.sequence > 1 && !row.prev_hash)
  )
    throw new Error("V1 system audit hash mismatch");
}

export async function inventory(
  v1: pg.Client,
  v2: pg.Client,
  sourceOrg: string,
  org: string,
  existing: boolean,
) {
  const counts: Record<string, number> = {},
    hashes: Record<string, string> = {};
  let total = 0,
    systemChainGaps = 0;
  for (const [kind, query] of Object.entries(queries)) {
    const hash = createHash("sha256");
    let ordinal = 0;
    // PostgreSQL's jsonb text preserves decimal precision. Only audit checks
    // round-trip via JS, matching the V1 writer. Bind all input values.
    await v1.query(
      `declare legacy_rows no scroll cursor for
       select to_jsonb(q)::text as payload from (${query}) q
       order by to_jsonb(q)::text collate "C"`,
      [sourceOrg],
    );
    while (true) {
      const batch = (
        await v1.query<{ payload: string }>("fetch forward 64 from legacy_rows")
      ).rows;
      if (!batch.length) break;
      const payloads = batch.map(({ payload }) => payload);
      for (const payload of payloads) {
        if (kind === "system_audit_events")
          verifySystemEvent(JSON.parse(payload));
        hash.update(sha(payload));
      }
      if (!existing)
        await v2.query(
          `insert into legacy_inventory(org,kind,ordinal,payload)
          select $1,$2,$3::bigint+i,payload::jsonb from unnest($4::text[]) with ordinality as t(payload,i)`,
          [org, kind, ordinal, payloads],
        );
      const result = await v2.query(
        "select ordinal,payload::text as payload from legacy_inventory where org=$1 and kind=$2 and ordinal>$3 and ordinal<=$4 order by ordinal for share",
        [org, kind, ordinal, ordinal + batch.length],
      );
      if (
        result.rows.length !== batch.length ||
        result.rows.some((r, i) => r.payload !== payloads[i])
      )
        throw new Error(`Target inventory drift: ${kind}`);
      ordinal += batch.length;
    }
    await v1.query("close legacy_rows");
    counts[kind] = ordinal;
    hashes[kind] = hash.digest("hex");
    total += ordinal;
  }
  const actual = await v2.query(
    "select count(*) as n from legacy_inventory where org=$1",
    [org],
  );
  if (Number(actual.rows[0].n) !== total)
    throw new Error("Target inventory count drift");
  const links = await v1.query(
    `select sequence,prev_hash,lag(sequence,1,0) over w as prior,lag(row_hash) over w as prior_hash
 from system_audit_events where organization_id=$1 window w as(order by sequence)`,
    [sourceOrg],
  );
  for (const row of links.rows) {
    if (row.sequence !== row.prior + 1) systemChainGaps++;
    else if (row.prev_hash !== row.prior_hash)
      throw new Error("V1 system audit chain mismatch");
  }
  return { counts, hashes, systemChainGaps };
}
