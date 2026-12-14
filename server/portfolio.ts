import type { Express } from "express";
import { z } from "zod";
import { member } from "./auth.js";
import { getDoc, check, mac, rows, log, one } from "./db.js";
import { verifyFiles } from "./evidence.js";
import { create } from "./drafts.js";
import { termsSchema, type Terms } from "../shared/model.js";

const change = z.strictObject({
  kind: z.enum(["Amendment", "Variation", "Extension", "Termination"]),
  effective: z.iso.date(),
  text: z.string().trim().min(1).max(8000),
  key: z.uuid(),
});
const update = z.strictObject({
  docs: z.array(z.uuid()).min(1).max(50),
  operation: z.enum(["archive", "restore", "notice"]),
  notice: termsSchema.shape.notice.optional(),
  reviewed: z
    .string()
    .regex(/^[\w-]{43}$/)
    .optional(),
});

export function portfolio(app: Express) {
  app.post(
    "/api/documents/:id/change",
    member("edit", async (db, u, req) => {
      const d = await getDoc(db, u, z.uuid().parse(req.params.id));
      check(
        d.status === "Completed" && d.proof && !d.erase_at,
        "Choose a completed agreement without pending erasure",
        409,
      );
      verifyFiles(d);
      const { kind, effective, text, key } = change.parse(req.body);
      const draft = {
        title: (kind + " · " + d.draft.title).slice(0, 140),
        body: [
          `## ${kind}`,
          `Related agreement · ${d.id}`,
          `Signed PDF SHA-256 · ${d.fingerprint}`,
          `Effective date · ${effective}`,
          "",
          text,
        ].join("\n"),
        terms: {
          ...d.terms,
          metadata: "",
          kind,
          value: "",
          effective,
          end: "",
        },
      };
      const idempotency = "change:" + d.id + ":" + key;
      const seen = await one(
        db,
        "select doc from requests where org=$1 and key=$2",
        [u.org, idempotency],
      );
      const child = await create(db, u, { draft, parent: d.id }, idempotency);
      if (!seen) await log(db, d.id, u.email, kind + " drafted", child.id);
      return child;
    }),
  );

  app.post(
    "/api/portfolio",
    member("edit", async (db, u, req) => {
      const { docs, operation, notice, reviewed } = update.parse(req.body);
      check(
        (operation === "notice") === (notice !== undefined),
        "Specify notice days only for notice changes",
        400,
      );
      check(
        new Set(docs).size === docs.length,
        "Choose each agreement only once",
        400,
      );
      // The same lock order is used for every set. Do not materialise PDF blobs.
      const records = await rows<{
        id: string;
        title: string;
        terms: Terms;
        archived: Date | null;
        updated: string;
      }>(
        db,
        `
      select id,draft->>'title' as title,terms,archived,updated::text
      from docs where org=$1 and id=any($2::uuid[]) and status='Completed'
      and proof is not null and erase_at is null order by id for update`,
        [u.org, docs],
      );
      check(
        records.length === docs.length,
        "Select completed workspace agreements without pending erasure. Legacy records are read-only.",
        404,
      );
      const digest = mac(
        JSON.stringify([
          "portfolio/v1",
          u.org,
          u.id,
          operation,
          notice,
          records,
        ]),
      );
      const plan = records.map((d) => ({
        id: d.id,
        title: d.title,
        party: d.terms.counterparty,
        before:
          operation === "notice"
            ? d.terms.notice
            : d.archived
              ? "Archived"
              : "Active",
        after:
          operation === "notice"
            ? notice
            : operation === "archive"
              ? "Archived"
              : "Active",
      }));
      if (!reviewed) return { digest, rows: plan };
      check(
        reviewed === digest,
        "One or more agreements changed. Review the list again.",
        409,
      );
      const changes = plan.filter((p) => p.before !== p.after);
      for (const p of changes) {
        if (operation === "notice")
          await db.query(
            "update docs set terms=jsonb_set(terms,'{notice}',to_jsonb($2::integer)),updated=clock_timestamp() where id=$1",
            [p.id, notice],
          );
        else
          await db.query(
            "update docs set archived=case when $2 then clock_timestamp() else null end, updated=clock_timestamp() where id=$1",
            [p.id, operation === "archive"],
          );
        await log(
          db,
          p.id,
          u.email,
          operation === "notice"
            ? "Notice period updated"
            : operation === "archive"
              ? "Archived"
              : "Restored to repository",
          JSON.stringify({ before: p.before, after: p.after, digest }),
        );
      }
      return { updated: changes.length };
    }),
  );
}
