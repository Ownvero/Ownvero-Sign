import type { Express } from "express";
import { z } from "zod";
import { compile, type Draft } from "../shared/model.js";
import { member } from "./auth.js";
import { check, one, sha, type DB } from "./db.js";

import {
  lines,
  extract,
  compare,
  findLines,
  analyse,
  ask,
  type Rule,
} from "./analysis.js";
export {
  extract,
  compare,
  findLines,
  analyse,
  ask,
  type Rule,
} from "./analysis.js";
import {
  modelConfig,
  modelReview,
  reserve,
  similar,
  draftWording,
} from "./inference.js";
export { modelConfig, modelReview } from "./inference.js";
const selection = z.strictObject({
  first: z.int().positive(),
  last: z.int().positive(),
});
const wording = z
  .string()
  .trim()
  .max(1500)
  .regex(/^[^\r\n\0]*$/);
const rule = z
  .strictObject({
    label: wording.min(1).max(80),
    kind: z.enum(["require", "flag"]),
    wording: wording.min(1),
    alternative: wording,
  })
  .refine(
    (r) => (r.kind !== "flag" || !r.alternative) && r.wording !== r.alternative,
  );
const playbookSchema = z.strictObject({
  version: z.int().min(0),
  rules: z
    .array(rule)
    .max(20)
    .refine(
      (rs) => new Set(rs.map((r) => r.label.toLowerCase())).size === rs.length,
      "Use a different name for each rule.",
    ),
});
export type Playbook = { version: number; rules: Rule[] };
async function latest(db: DB, org: string): Promise<Playbook> {
  return (
    (await one<Playbook>(
      db,
      "select version, rules from review_playbooks where org=$1 order by version desc limit 1",
      [org],
    )) ?? { version: 0, rules: [] }
  );
}
async function readDocument(db: DB, org: string, id: string) {
  const doc = await one<{ revision: number; draft: Draft }>(
    db,
    "select revision,draft - 'images' as draft from docs d where id=$1 and org=$2 and not exists(select 1 from legacy_archive a where a.doc=d.id)",
    [id, org],
  );
  check(doc, "Document unavailable for text review", 404);
  return doc;
}
function prepared(draft: Draft) {
  const body = compile(draft).body;
  check(
    body.length <= 160000 &&
      body.split("\n").length <= 6000 &&
      body.split("\n").every((s) => s.length <= 8192),
    "Review supports up to 160,000 characters across 6,000 lines of 8,192 characters each.",
    400,
  );
  return body;
}
function difference(previous: string, body: string) {
  const diff = compare(previous, body);
  return {
    added: diff.added.slice(0, 50),
    removed: diff.removed.slice(0, 50),
    truncated: diff.added.length > 50 || diff.removed.length > 50,
  };
}
const request = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("review") }),
  z.strictObject({
    mode: z.literal("ask"),
    query: z.string().trim().min(1).max(200),
    fingerprint: z.string(),
  }),
  z.strictObject({
    mode: z.literal("contrast"),
    id: z.uuid(),
    revision: z.int().positive(),
    fingerprint: z.string(),
  }),
  z.strictObject({
    mode: z.literal("search"),
    fingerprint: z.string().optional(),
    query: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    mode: z.literal("compare"),
    revision: z.int().positive(),
    fingerprint: z.string().optional(),
  }),
  z.strictObject({
    mode: z.literal("semantic"),
    selection,
    query: z.string().trim().min(1).max(300),
    consent: z.literal(true),
    fingerprint: z.string(),
  }),
  z.strictObject({
    mode: z.literal("model"),
    selection,
    action: z.enum(["summary", "risks", "explain", "drafting", "related"]),
    query: z.string().max(300),
    consent: z.literal(true),
    fingerprint: z.string(),
  }),
]);
export function intelligence(app: Express) {
  app.get(
    "/api/intelligence/drafting",
    member("edit", async (db, user) => {
      const settings = modelConfig();
      return {
        provider: settings ? { url: settings.url, name: settings.model } : null,
        playbook: await latest(db, user.org),
      };
    }),
  );
  app.post(
    "/api/intelligence/:id/wording",
    member("edit", async (db, user, req) => {
      const input = z
        .strictObject({
          brief: z.string().trim().min(8).max(1200),
          consent: z.literal(true),
          url: z.string(),
          name: z.string(),
          revision: z.int().positive(),
        })
        .parse(req.body);
      const settings = modelConfig();
      check(
        settings && input.url === settings.url && input.name === settings.model,
        "The drafting provider changed. Reload and review its settings.",
        409,
      );
      const doc = await one<{ status: string; revision: number }>(
        db,
        "select revision,status from docs where id=$1 and org=$2",
        [z.uuid().parse(req.params.id), user.org],
      );
      check(doc, "Document unavailable", 404);
      check(
        doc.status === "Draft" && doc.revision === input.revision,
        "The draft changed. Reopen it to continue.",
        409,
      );
      return draftWording(input.brief, input.consent, settings, () =>
        reserve(user.org),
      );
    }),
  );
  app.get(
    "/api/intelligence/playbook",
    member("read", (db, user) => latest(db, user.org)),
  );
  app.post(
    "/api/intelligence/playbook",
    member("owner", async (db, user, req) => {
      const input = playbookSchema.parse(req.body);
      await db.query("select id from spaces where id=$1 for update", [
        user.org,
      ]);
      const current = await latest(db, user.org);
      check(
        current.version === input.version,
        "The playbook changed. Reload and review the latest rules.",
        409,
      );
      await db.query(
        "insert into review_playbooks(org,version,actor,rules) values($1,$2,$3,$4)",
        [user.org, input.version + 1, user.id, JSON.stringify(input.rules)],
      );
      return { version: input.version + 1, rules: input.rules };
    }),
  );
  app.post(
    "/api/intelligence/:id",
    member("read", async (db, user, req) => {
      const input = request.parse(req.body);
      const id = z.uuid().parse(req.params.id);
      const doc = await readDocument(db, user.org, id);
      const body = prepared(doc.draft);
      const settings = modelConfig();
      const embeddings = modelConfig("EMBEDDINGS");
      const editable = user.role !== "viewer";
      const fingerprint = sha(
        JSON.stringify([
          id,
          doc.revision,
          body,
          settings?.url,
          settings?.model,
          embeddings?.url,
          embeddings?.model,
        ]),
      );
      if (input.mode === "model" || input.mode === "semantic") check(editable);
      if ("fingerprint" in input && input.fingerprint !== undefined)
        check(
          input.fingerprint === fingerprint,
          "The document changed. Reopen the review.",
          409,
        );
      switch (input.mode) {
        case "ask":
          return ask(body, input.query);
        case "contrast": {
          check(id !== input.id, "Choose another document.", 400);
          const other = await readDocument(db, user.org, input.id);
          check(
            other.revision === input.revision,
            "The comparison document changed. Reload to continue.",
            409,
          );
          return difference(prepared(other.draft), body);
        }
        case "search":
          return findLines(body, input.query).slice(0, 50);
        case "compare": {
          check(
            input.revision < doc.revision,
            "Choose an earlier revision.",
            400,
          );
          const version = await one<{ draft: Draft }>(
            db,
            "select draft - 'images' as draft from versions where doc=$1 and revision=$2",
            [id, input.revision],
          );
          check(version, "Revision unavailable", 404);
          return difference(prepared(version.draft), body);
        }
        case "semantic":
          check(embeddings);
          return similar(
            body,
            input.query,
            input.consent,
            embeddings,
            input.selection,
            () => reserve(user.org),
          );
        case "model":
          check(settings);
          return modelReview(
            body,
            input.action,
            input.query,
            input.consent,
            settings,
            input.selection,
            () => reserve(user.org),
          );
        case "review": {
          const candidates = extract(body);
          const playbook = await latest(db, user.org);
          return {
            editable,
            revision: doc.revision,
            playbook,
            analysis: analyse(body, playbook.rules),
            email: user.email,
            candidates: candidates.slice(0, 30),
            total: candidates.length,
            fingerprint,
            source: editable && (settings || embeddings) ? lines(body) : [],
            embeddings:
              embeddings && editable && lines(body).length
                ? { url: embeddings.url, name: embeddings.model }
                : null,
            provider:
              settings && editable && lines(body).length
                ? { url: settings.url, name: settings.model }
                : null,
          };
        }
      }
    }),
  );
}
