import { readFile, realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { z } from "zod";
import { sha } from "../server/db.js";
import {
  amount,
  draftSchema,
  emptyTerms,
  termsSchema,
} from "../shared/model.js";

const optionsSchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
  sourceOrg: z.string().min(1),
  org: z.uuid(),
  owner: z.uuid(),
  root: z.string().min(1),
  apply: z.boolean().optional(),
});
type Options = z.infer<typeof optionsSchema>;

function sorted(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(sorted).join(",")}]`;
  return `{${Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${sorted(v)}`)
    .join(",")}}`;
}

// Match the V1.2 event format, including its camel-case property names and integer times.
function checkChain(events: pg.QueryResultRow[]) {
  let previous: string | null = null,
    position = 0,
    unchained = 0;
  for (const row of events) {
    if (
      row.sequence === null &&
      row.row_hash === null &&
      row.prev_hash === null
    ) {
      unchained++;
      continue;
    }
    const fields = {
      actorEmail: row.actor_email,
      actorType: row.actor_type,
      createdAt: Number(row.created_at),
      envelopeId: row.envelope_id,
      event: row.event,
      id: row.id,
      ipAddress: row.ip_address,
      metadata: row.metadata,
      sequence: row.sequence,
      userAgent: row.user_agent,
    };
    const digest = sha(`${previous ?? ""}\n${sorted(fields)}`);
    if (
      row.sequence !== ++position ||
      row.prev_hash !== previous ||
      row.row_hash !== digest
    )
      throw new Error("V1 event chain mismatch");
    previous = digest;
  }
  if (!events.some((e) => e.event === "completed"))
    throw new Error("Missing completion event");
  return { head: previous, chained: position, unchained };
}

async function snapshot(v1: pg.Client, env: pg.QueryResultRow, root: string) {
  const id = env.id;
  const rows = async (sql: string, params: string[] = [id]) =>
    (await v1.query(sql, params)).rows;
  const events = await rows(
    "select * from audit_events where envelope_id=$1 order by sequence nulls first,created_at,id",
  );
  const audit = checkChain(events);
  const pages = await rows(
    "select * from envelope_pages where envelope_id=$1 order by page_number",
  );
  if (
    pages.length !== env.page_count ||
    pages.some((p, i) => p.page_number !== i + 1)
  )
    throw new Error("V1 page count mismatch");
  const signers = await rows(
    "select id,name,email,role,status,sign_order,signing_step,created_at,updated_at,consented_at,signed_at,signature_meaning,require_email_code from signers where envelope_id=$1 order by sign_order,id",
  );
  const fields = await rows(
    "select * from fields where envelope_id=$1 order by id",
  );
  const scoped = [id, env.organization_id];
  const builders = await rows(
    "select * from builder_documents where envelope_id=$1 and organization_id=$2 order by id",
    scoped,
  );
  const revisions = await rows(
    "select id,signer_id,provider,level,state,base_sha256,revision_key,content_digest,submitted_at,created_at,completed_at from provider_signing_sessions where envelope_id=$1 order by id",
  );
  const agreement =
    (
      await rows(
        "select a.*,effective_date::text as effective_date,end_date::text as end_date,renewal_reminded_for::text as renewal_reminded_for from agreement_records a where envelope_id=$1 and organization_id=$2",
        scoped,
      )
    )[0] ?? null;
  const publicCertificates = await rows(
    "select id,certificate_pem,created_at,retired_at from seal_keys where organization_id=$1 order by id",
    [env.organization_id],
  );
  const files = new Map<string, { bytes: Buffer; sha: string }>();
  let total = 0;
  const read = async (key: string, hash?: string) => {
    const parts = key?.split("/");
    if (
      !parts ||
      parts.some(
        (part) => !part || part === "." || part === ".." || part.includes("\\"),
      )
    )
      throw new Error("Invalid legacy path");
    const index = parts[0] === "orgs" ? 2 : 0;
    if (
      (index && parts[1] !== env.organization_id) ||
      parts[index] !== "users" ||
      parts[index + 2] !== "envelopes" ||
      parts[index + 3] !== id
    )
      throw new Error("Cross-tenant or mismatched file path");
    const path = join(root, key);
    if ((await realpath(path)) !== path)
      throw new Error("Refusing a symlink in legacy storage");
    const details = await stat(path);
    if (!details.isFile() || details.size > 128 * 1024 * 1024)
      throw new Error("Unsupported legacy object size or file type");
    total += details.size;
    if (total > 256 * 1024 * 1024)
      throw new Error("Legacy envelope exceeds archive memory limit");
    const bytes = await readFile(path);
    const digest = sha(bytes);
    if (hash !== undefined && digest !== hash)
      throw new Error("V1 file hash mismatch");
    files.set(key, { bytes, sha: digest });
    return bytes;
  };
  if (
    !env.completed_at ||
    !env.signed_pdf_sha256 ||
    !env.evidence_sha256 ||
    !env.evidence_key?.endsWith("/internal.pdf")
  )
    throw new Error("Missing completion evidence or unsupported legacy format");
  const source = await read(env.source_pdf_key, env.source_pdf_hash);
  const final = await read(env.signed_pdf_key, env.signed_pdf_sha256);
  const certificate = await read(env.evidence_key, env.evidence_sha256);
  if (source.length !== Number(env.source_pdf_size_bytes))
    throw new Error("Original size mismatch");
  if (env.recipient_evidence_sha256)
    await read(
      env.evidence_key.replace(/internal\.pdf$/, "recipient.pdf"),
      env.recipient_evidence_sha256,
    );
  if (env.revision_key) await read(env.revision_key, env.revision_sha256);
  for (const field of fields) if (field.image_key) await read(field.image_key);
  for (const revision of revisions)
    if (
      revision.revision_key &&
      revision.completed_at &&
      !files.has(revision.revision_key)
    )
      await read(revision.revision_key);
  if (!files.size || !signers.length)
    throw new Error("No archived files or recipients");
  const entries = Array.from(files, ([key, item]) => ({
    key,
    sha: item.sha,
    size: item.bytes.length,
  }));
  const manifest = {
    format: "PACTORA-V1.2",
    envelope: env,
    events,
    audit,
    pages,
    signers,
    fields,
    builders,
    revisions,
    agreement,
    publicCertificates,
    files: entries,
  };
  const terms = termsSchema.parse({
    ...emptyTerms,
    kind: "Archived agreement",
    counterparty: agreement?.counterparty ?? "",
    currency: agreement?.currency ?? emptyTerms.currency,
    value:
      agreement?.contract_value_cents == null
        ? ""
        : amount(BigInt(agreement.contract_value_cents)),
    effective: agreement?.effective_date ?? "",
    end: agreement?.end_date ?? "",
    notice: agreement?.renewal_notice_days ?? 30,
  });
  const draft = draftSchema.parse({ title: env.title, terms });
  return { source, final, certificate, manifest, files, draft, terms };
}

export async function migrate(input: Options) {
  const config = optionsSchema.parse(input);
  if (config.source === config.target)
    throw new Error("Source and target databases must be separate");
  const root = await realpath(resolve(config.root));
  const v1 = new pg.Client({ connectionString: config.source }),
    v2 = new pg.Client({ connectionString: config.target });
  const report = {
    dryRun: !config.apply,
    inserted: 0,
    existing: 0,
    files: 0,
    events: 0,
    unchained: 0,
    excluded: 0,
    receipts: [] as { legacy: string; manifestSha256: string }[],
  };
  const { org, sourceOrg, owner } = config;
  try {
    await v1.connect();
    await v1.query("begin isolation level repeatable read read only");
    await v2.connect();
    await v2.query("begin");
    await v2.query("select pg_advisory_xact_lock(hashtextextended($1,23))", [
      org,
    ]);
    if (
      !(
        await v2.query(
          "select id from members where org=$1 and id=$2 and role='owner' for share",
          [org, owner],
        )
      ).rowCount
    )
      throw new Error("Explicit target workspace owner required");
    if (
      !(await v1.query("select id from organizations where id=$1", [sourceOrg]))
        .rowCount
    )
      throw new Error("Source organisation not found");
    const records = (
      await v1.query(
        "select * from envelopes where organization_id=$1 order by id",
        [sourceOrg],
      )
    ).rows;
    const ids = new Set(
      records.filter((e) => e.status === "completed").map((e) => e.id),
    );
    const archived = await v2.query(
      "select legacy_id from legacy_archive where org=$1 and manifest->'envelope'->>'organization_id'=$2 for update",
      [org, sourceOrg],
    );
    if (archived.rows.some((a) => !ids.has(a.legacy_id)))
      throw new Error("An archived envelope is missing from the snapshot");
    for (const env of records) {
      if (env.status !== "completed") {
        report.excluded++;
        continue;
      }
      const { source, final, certificate, files, manifest, draft, terms } =
        await snapshot(v1, env, root);
      const key = [org, env.id];
      const record = (
        await v2.query(
          "select doc from legacy_archive where org=$1 and legacy_id=$2 for update",
          key,
        )
      ).rows[0];
      if (!record) {
        const doc = (
          await v2.query(
            `insert into docs(org,owner,draft,terms,status,hold,source,final,certificate,digest,fingerprint,created,updated,sent,completed)
     values($1,$2,$3,$4,'Completed',true,$5,$6,$7,$8,$9,to_timestamp($10),to_timestamp($11),to_timestamp($12),to_timestamp($13)) returning id`,
            [
              org,
              owner,
              draft,
              terms,
              source,
              final,
              certificate,
              env.source_pdf_hash,
              env.signed_pdf_sha256,
              env.created_at,
              env.updated_at,
              env.sent_at,
              env.completed_at,
            ],
          )
        ).rows[0].id;
        await v2.query(
          "insert into legacy_archive(org,legacy_id,doc,manifest) values ($1,$2,$3,$4)",
          [org, env.id, doc, manifest],
        );
        for (const [location, entry] of files)
          await v2.query(
            "insert into legacy_files(doc,location,bytes,sha) values ($1,$2,$3,$4)",
            [doc, location, entry.bytes, entry.sha],
          );
        report.inserted++;
      } else report.existing++;
      // Read back both newly inserted data and previous imports. Never overwrite a mismatch.
      const row = (
        await v2.query(
          "select d.*,a.manifest from legacy_archive a join docs d on d.org=a.org and d.id=a.doc where a.org=$1 and a.legacy_id=$2 for update",
          key,
        )
      ).rows[0];
      if (
        !row ||
        row.owner !== owner ||
        row.status !== "Completed" ||
        row.proof ||
        row.sealed ||
        !row.hold ||
        row.digest !== sha(source) ||
        row.fingerprint !== sha(final) ||
        !source.equals(row.source) ||
        !final.equals(row.final) ||
        !certificate.equals(row.certificate) ||
        sorted(row.manifest) !== sorted(manifest) ||
        sorted(row.draft) !== sorted(draft) ||
        sorted(row.terms) !== sorted(terms) ||
        Number(row.completed) !== Number(env.completed_at) * 1000
      )
        throw new Error("Target archive drift");
      const retained = (
        await v2.query(
          "select location,sha,bytes from legacy_files where doc=$1 for share",
          [row.id],
        )
      ).rows;
      if (
        retained.length !== files.size ||
        retained.some(
          (r) => files.get(r.location)?.sha !== r.sha || sha(r.bytes) !== r.sha,
        )
      )
        throw new Error("Target file drift");
      report.files += files.size;
      report.events += manifest.events.length;
      report.unchained += manifest.audit.unchained;
      report.receipts.push({
        legacy: env.id,
        manifestSha256: sha(sorted(manifest)),
      });
    }
    if (report.inserted + report.existing !== ids.size)
      throw new Error("Record count mismatch");
    await v1.query("rollback");
    await v2.query(config.apply ? "commit" : "rollback");
    return report;
  } finally {
    // A disconnected transaction is rolled back, including any partially inserted envelope.
    await Promise.allSettled([v1.end(), v2.end()]);
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const {
    V1_URL: source,
    V1_ORG: sourceOrg,
    V1_STORAGE: root,
    DATABASE_URL: target,
    V2_ORG: org,
    V2_OWNER: owner,
  } = process.env;
  if (!source || !sourceOrg || !root || !target || !org || !owner)
    throw new Error(
      "Set V1_URL, V1_ORG, V1_STORAGE, DATABASE_URL, V2_ORG and V2_OWNER",
    );
  console.log(
    JSON.stringify(
      await migrate({
        source,
        sourceOrg,
        root,
        target,
        org,
        owner,
        apply: process.argv[2] === "--apply",
      }),
      null,
      2,
    ),
  );
}
