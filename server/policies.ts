import type { Express } from "express";
import { z } from "zod";
import {
  cents,
  compile,
  totals,
  validAmount,
  termsSchema,
  type Draft,
} from "../shared/model.js";
import { member } from "./auth.js";
import {
  check,
  getDoc,
  log,
  mac,
  one,
  rows,
  sha,
  type DB,
  type Doc,
} from "./db.js";
import { commitment } from "./evidence.js";
import { render } from "./pdf.js";

const criteria = z.strictObject({
  name: z.string().trim().min(1).max(80),
  kind: z.string().trim().max(80),
  department: z.string().trim().max(80),
  risk: z.enum(["", "Low", "Medium", "High"]),
  currency: termsSchema.shape.currency,
  minimum: termsSchema.shape.value,
});
type Criteria = z.infer<typeof criteria>;
type Rule = {
  id: string;
  criteria: Criteria;
  reviewer: string;
  email: string;
  active: boolean;
};
const risks = ["", "Low", "Medium", "High"];
export function applies(c: Criteria, draft: Pick<Draft, "terms" | "lines">) {
  const { terms: t, lines } = draft;
  // Missing classification or a foreign currency cannot evade a requirement.
  if (
    c.kind &&
    t.kind.trim() &&
    c.kind.toLowerCase() !== t.kind.trim().toLowerCase()
  )
    return false;
  if (
    c.department &&
    t.department?.trim() &&
    c.department.toLowerCase() !== t.department.trim().toLowerCase()
  )
    return false;
  if (c.risk && t.risk && risks.indexOf(t.risk) < risks.indexOf(c.risk))
    return false;
  if (!c.minimum || !t.value || c.currency !== t.currency) return true;
  const threshold = cents(c.minimum, t.currency);
  return (
    cents(t.value, t.currency) >= threshold ||
    totals({ terms: t, lines }).firstYear >= threshold
  );
}
async function rules(db: DB, org: string) {
  // Publication and retirement take an exclusive lock on the same workspace.
  await db.query("select id from spaces where id=$1 for share", [org]);
  return rows<Rule>(
    db,
    `select p.id,p.criteria,p.reviewer,m.email,
    (not m.suspended and m.role<>'viewer' and m.org=p.org) as active
    from approval_policies p join members m on p.reviewer=m.id
    where p.org=$1 and retired is null order by p.created for share of m`,
    [org],
  );
}
function seal(d: Doc, r: Rule, digest: string, decision: string) {
  return mac(
    JSON.stringify([
      "workspace-review/v1",
      d.revision,
      commitment(d.id, digest, d.draft),
      r.id,
      r.criteria,
      r.reviewer,
      decision,
    ]),
  );
}
export async function enforceApprovalPolicy(db: DB, d: Doc, digest: string) {
  for (const r of await rules(db, d.org)) {
    if (!applies(r.criteria, d.draft)) continue;
    const result = await one(
      db,
      `select receipt from workspace_reviews where doc=$1 and revision=$2 and policy=$3
      and reviewer=$4 and decision='approve'`,
      [d.id, d.revision, r.id, r.reviewer],
    );
    check(
      r.active &&
        d.owner !== r.reviewer &&
        result?.receipt === seal(d, r, digest, "approve"),
      "Workspace approval required · " +
        r.criteria.name +
        ". Open Approvals for this version. Prepare individual drafts for personalisation.",
      409,
    );
  }
}

export function approvalRoutes(app: Express) {
  app.post(
    "/api/policies",
    member("owner", async (db, u, req) => {
      const { reviewer, ...rule } = criteria
        .extend({ reviewer: z.uuid() })
        .refine((r) => !r.minimum || validAmount(r.minimum, r.currency), {
          message: "Check threshold decimal places.",
        })
        .parse(req.body);
      await db.query("select id from spaces where id=$1 for update", [u.org]);
      check(
        await one(
          db,
          "select id from members where id=$1 and org=$2 and not suspended and role<>'viewer' for share",
          [reviewer, u.org],
        ),
        "Choose an active reviewer with editing rights",
        400,
      );
      check(
        (await rules(db, u.org)).length < 20,
        "Retire an existing rule before adding another",
        409,
      );
      return one(
        db,
        "insert into approval_policies(org,reviewer,criteria,created_by) values($1,$2,$3,$4) returning id",
        [u.org, reviewer, rule, u.id],
      );
    }),
  );
  app.post(
    "/api/policies/:id/retire",
    member("owner", async (db, u, req) => {
      await db.query("select id from spaces where id=$1 for update", [u.org]);
      check(
        (
          await db.query(
            "update approval_policies set retired=clock_timestamp(),retired_by=$3 where org=$1 and id=$2 and retired is null",
            [u.org, z.uuid().parse(req.params.id), u.id],
          )
        ).rowCount,
        "Rule unavailable",
        404,
      );
      return {};
    }),
  );
  app.get(
    "/api/policies",
    member("edit", async (db, u) => {
      const policies = await rules(db, u.org);
      if (!policies.length) return { policies, queue: [] };
      const docs = await rows<
        Pick<Doc, "id" | "owner" | "revision" | "draft"> & {
          decisions: Record<string, string> | null;
        }
      >(
        db,
        `
      select id,owner,revision,jsonb_build_object('title',draft->'title','terms',draft->'terms','lines',draft->'lines') draft,
        (select jsonb_object_agg(policy,decision) from workspace_reviews w where w.doc=d.id and w.revision=d.revision) decisions
        from docs d where d.org=$1 and status='Draft' and erase_at is null order by updated desc`,
        [u.org],
      );
      return {
        policies,
        queue: docs.flatMap((d) =>
          policies
            .filter((r) => applies(r.criteria, d.draft))
            .map((r) => ({
              doc: d.id,
              revision: d.revision,
              title: d.draft.title,
              policy: r.id,
              decision: d.decisions?.[r.id],
              blocked: !r.active || r.reviewer === d.owner,
            })),
        ),
      };
    }),
  );
  app.post(
    "/api/documents/:id/policy",
    member("edit", async (db, u, req) => {
      const d = await getDoc(db, u, z.uuid().parse(req.params.id));
      const input = z
        .strictObject({
          policy: z.uuid(),
          revision: z.int(),
          reviewed: z.string().regex(/^[a-f0-9]{64}$/),
          decision: z.enum(["approve", "decline"]),
        })
        .parse(req.body);
      const r = (await rules(db, u.org)).find((p) => p.id === input.policy);
      check(
        r?.active && r.reviewer === u.id && d.owner !== u.id,
        "Only the designated reviewer can act. Draft owners cannot approve their own work.",
      );
      check(
        d.status === "Draft" &&
          !d.erase_at &&
          input.revision === d.revision &&
          applies(r.criteria, d.draft),
        "Reopen the current draft",
        409,
      );
      const digest = sha((await render(compile(d.draft))).bytes);
      check(
        input.reviewed === digest,
        "The reviewed PDF does not match this version",
        409,
      );
      const receipt = seal(d, r, digest, input.decision);
      await db.query(
        "insert into workspace_reviews(doc,revision,policy,reviewer,decision,receipt) values($1,$2,$3,$4,$5,$6)",
        [d.id, d.revision, r.id, u.id, input.decision, receipt],
      );
      await log(
        db,
        d.id,
        u.email,
        input.decision === "approve"
          ? "Workspace approval"
          : "Changes requested",
        JSON.stringify({
          policy: r.id,
          rule: r.criteria.name,
          revision: d.revision,
          digest,
          receipt,
        }),
      );
      return {};
    }),
  );
}
