import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type pg from "pg";
import type { z } from "zod";
import { sha } from "../server/db.js";
import { inventory } from "./legacy-inventory.js";
import { checkChain, fileReader, sorted } from "./legacy-source.js";
import {
  planPromotions,
  promote,
  selectionSchema,
} from "./legacy-promotion.js";

export { selectionSchema };
type Settings = {
  sourceOrg: string;
  org: string;
  owner: string;
  root: string;
  apply?: boolean;
  reviewed?: string;
  selection?: z.infer<typeof selectionSchema>;
};

async function snapshotObjects(
  v1: pg.Client,
  v2: pg.Client,
  settings: Settings,
  records: pg.QueryResultRow[],
  existing: boolean,
) {
  const { org, sourceOrg, root } = settings;
  const inventoryHash = createHash("sha256");
  let objects = 0,
    bytes = 0,
    unchained = 0;
  const templates = (
    await v1.query(
      'select * from templates where organization_id=$1 order by id collate "C"',
      [sourceOrg],
    )
  ).rows;
  for (const [kind, items] of [
    ["envelopes", records],
    ["templates", templates],
  ] as const) {
    for (const row of items) {
      // Completed records and their files are already checked by the archive path.
      if (kind === "envelopes" && row.status === "completed") continue;
      const { read, files } = fileReader(root, row, kind);
      const original = await read(row.source_pdf_key, row.source_pdf_hash);
      if (original.length !== Number(row.source_pdf_size_bytes))
        throw new Error("V1 source PDF size mismatch");
      if (kind === "envelopes") {
        const events = (
          await v1.query(
            "select * from audit_events where envelope_id=$1 order by sequence nulls first,created_at,id",
            [row.id],
          )
        ).rows;
        unchained += checkChain(events, false).unchained;
        const pages = await v1.query(
          "select page_number from envelope_pages where envelope_id=$1 order by page_number",
          [row.id],
        );
        if (
          pages.rowCount !== row.page_count ||
          pages.rows.some((p, i) => p.page_number !== i + 1)
        )
          throw new Error("V1 page count mismatch");
        for (const [key, hash] of [
          [row.revision_key, row.revision_sha256],
          [row.signed_pdf_key, row.signed_pdf_sha256],
          [row.evidence_key, row.evidence_sha256],
        ]) {
          if (!key && hash)
            throw new Error("V1 file digest without a reference");
          if (key) await read(key, hash ?? undefined);
        }
        if (row.recipient_evidence_sha256) {
          if (!/\/internal\.(?:pdf|json)$/.test(row.evidence_key))
            throw new Error("V1 recipient evidence lacks an internal key");
          await read(
            row.evidence_key.replace(/internal\.(pdf|json)$/, "recipient.$1"),
            row.recipient_evidence_sha256,
          );
        }
        const links = await v1.query(
          `select image_key as location from fields where envelope_id=$1 and image_key is not null
         union select revision_key from provider_signing_sessions where envelope_id=$1 and state='completed'
         order by location`,
          [row.id],
        );
        for (const { location } of links.rows)
          if (!files.has(location)) await read(location);
      }
      for (const [location, file] of files) {
        if (!existing)
          await v2.query(
            "insert into legacy_objects(org,location,sha,bytes) values($1,$2,$3,$4)",
            [org, location, file.sha, file.bytes],
          );
        const stored = (
          await v2.query(
            "select sha,bytes from legacy_objects where org=$1 and location=$2 for share",
            [org, location],
          )
        ).rows[0];
        if (
          !stored ||
          stored.sha !== file.sha ||
          !file.bytes.equals(stored.bytes)
        )
          throw new Error("Target legacy object drift");
        inventoryHash.update(
          sha(sorted([location, file.sha, file.bytes.length])),
        );
        objects++;
        bytes += file.bytes.length;
      }
    }
  }
  const actual = await v2.query(
    "select count(*) as n from legacy_objects where org=$1",
    [org],
  );
  if (Number(actual.rows[0].n) !== objects)
    throw new Error("Target legacy object count drift");
  return {
    objects,
    bytes,
    unchained,
    objectDigest: inventoryHash.digest("hex"),
  };
}

export async function stageWorkspace(
  v1: pg.Client,
  v2: pg.PoolClient,
  settings: Settings,
  records: pg.QueryResultRow[],
  receipts: { legacy: string; manifestSha256: string }[],
) {
  const { org, owner, sourceOrg, selection, apply, reviewed } = settings;
  if (apply && !reviewed)
    throw new Error("Apply requires a reviewed workspace SHA-256 from preview");
  // Avoid DDL races with other first-time rehearsals in the same target.
  await v2.query("select pg_advisory_xact_lock(772315)");
  await v2.query(
    await readFile(new URL("./legacy-workspace.sql", import.meta.url), "utf8"),
  );
  const prior = (
    await v2.query(
      "select org,source_org,owner,digest from legacy_workspaces where org=$1 or source_org=$2 for update",
      [org, sourceOrg],
    )
  ).rows[0];
  if (
    prior &&
    (prior.org !== org ||
      prior.owner !== owner ||
      prior.source_org !== sourceOrg)
  )
    throw new Error("Workspace mapping drift");
  if (!prior)
    await v2.query(
      "insert into legacy_workspaces(org,source_org,owner,digest) values($1,$2,$3,'pending')",
      [org, sourceOrg, owner],
    );
  const rows = await inventory(v1, v2, sourceOrg, org, Boolean(prior));
  if (
    rows.counts.envelopes !== records.length ||
    rows.counts.organizations !== 1
  )
    throw new Error("Workspace inventory mismatch");
  const objects = await snapshotObjects(
    v1,
    v2,
    settings,
    records,
    Boolean(prior),
  );
  const promotions = await planPromotions(v2, org, selection);
  const digest = sha(
    sorted({
      format: "Ownvero-Sign-V1.2-workspace-1",
      sourceOrg,
      org,
      owner,
      rows,
      objects,
      receipts,
      promotions,
    }),
  );
  if (reviewed && digest !== reviewed)
    throw new Error(
      "Source, selection or target differs from the reviewed workspace",
    );
  if (prior && prior.digest !== digest)
    throw new Error(
      "Snapshot drift. Rehearse the new snapshot in a fresh target.",
    );
  if (!prior)
    await v2.query("update legacy_workspaces set digest=$2 where org=$1", [
      org,
      digest,
    ]);
  if (prior || apply) await promote(v2, org, owner, promotions, Boolean(prior));
  return {
    digest,
    cutover: "blocked" as const,
    authority: "V1 only",
    sourceOrg,
    org,
    owner,
    active: records.filter((e) => e.status === "sent").length,
    draft: records.filter((e) => e.status === "draft").length,
    staged: records.length - receipts.length,
    ...rows,
    ...objects,
    selected: promotions.map((p) => ({ kind: p.kind, id: p.id })),
  };
}
