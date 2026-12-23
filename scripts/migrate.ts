import {
  fileReader,
  sorted,
  checkChain,
  checkSource,
} from "./legacy-source.js";
import { stageWorkspace, selectionSchema } from "./legacy-workspace.js";
import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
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
  workspace: z.boolean().optional(),
  reviewed: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  selection: selectionSchema.optional(),
});
type Options = z.input<typeof optionsSchema>;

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
  const { files, read } = fileReader(root, env);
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
    format: "Ownvero-Sign-V1.2",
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
    targetPool = new pg.Pool({ connectionString: config.target, max: 1 });
  let connection: pg.PoolClient | undefined;
  const report = {
    dryRun: !config.apply,
    workspace: undefined as
      Awaited<ReturnType<typeof stageWorkspace>> | undefined,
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
    await v1.query("set local search_path=pg_catalog,public");
    await v1.query("set local time zone 'UTC'");
    await v1.query("select set_config('app.current_organization_id',$1,true)", [
      sourceOrg,
    ]);
    if (config.workspace) await checkSource(v1);
    const v2 = await targetPool.connect();
    connection = v2;
    const sourceMarker = (
      await v2.query("select to_regclass('public.envelopes') as v1")
    ).rows[0];
    if (sourceMarker.v1)
      throw new Error("Target contains V1 tables. Use a separate V2 database.");
    await v2.query("begin");
    await v2.query("set local time zone 'UTC'");
    await v2.query("set local search_path=public");
    await v2.query("select pg_advisory_xact_lock(hashtextextended($1,23))", [
      org,
    ]);
    if (
      !(
        await v2.query(
          "select id from members where org=$1 and id=$2 and role='owner' and not suspended for share",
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
    if (config.workspace) {
      report.workspace = await stageWorkspace(
        v1,
        v2,
        { ...config, root },
        records,
        report.receipts,
      );
    } else if (config.reviewed || config.selection)
      throw new Error("Workspace review requires --workspace");
    await v1.query("rollback");
    await v2.query(config.apply ? "commit" : "rollback");
    return report;
  } finally {
    // A disconnected transaction is rolled back, including any partially inserted envelope.
    connection?.release(true);
    await Promise.allSettled([v1.end(), targetPool.end()]);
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
  const args = process.argv.slice(2);
  if (args.some((flag) => flag !== "--workspace" && flag !== "--apply"))
    throw new Error("Usage: scripts/migrate.ts [--workspace] [--apply]");
  console.log(
    JSON.stringify(
      await migrate({
        source,
        sourceOrg,
        root,
        target,
        org,
        owner,
        apply: args.includes("--apply"),
        workspace: args.includes("--workspace"),
        reviewed: process.env.V1_REVIEWED_SHA256,
        selection: process.env.V1_SELECTION
          ? JSON.parse(await readFile(process.env.V1_SELECTION, "utf8"))
          : undefined,
      }),
      null,
      2,
    ),
  );
}
