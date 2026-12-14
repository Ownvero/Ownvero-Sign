import { negotiation } from "./negotiation.js";
import { portfolio } from "./portfolio.js";
import { approvalRoutes } from "./policies.js";
import type { Express } from "express";
import { z } from "zod";
import { draftSchema, termsSchema } from "../shared/model.js";
import { member } from "./auth.js";
import { check, log, one, rows } from "./db.js";
import { create } from "./drafts.js";

export function lifecycle(app: Express) {
  approvalRoutes(app);
  portfolio(app);
  negotiation(app);
  app.get(
    "/api/intake",
    member("read", (db, u) =>
      rows(
        db,
        `select r.id,r.title,r.terms,r.brief,r.created,r.reason,r.doc,r.reviewed,
        m.name as requester,a.name as reviewer
      from contract_requests r join members m on r.requester=m.id left join members a on a.id=r.reviewer
      where r.org=$1 and ($2 or r.requester=$3) order by r.reviewed nulls first,r.created desc`,
        [u.org, u.role !== "viewer", u.id],
      ),
    ),
  );
  app.post(
    "/api/intake",
    member("read", async (db, u, req) => {
      const { title, brief, terms } = z
        .strictObject({
          title: draftSchema.shape.title,
          brief: z.string().trim().min(1).max(1500),
          terms: termsSchema,
        })
        .parse(req.body);
      check(
        terms.kind.trim() && terms.counterparty.trim(),
        "Enter a type and counterparty",
        400,
      );
      check(
        !terms.end || terms.end >= terms.effective,
        "Check the agreement dates",
        400,
      );
      return one(
        db,
        "insert into contract_requests(org,requester,title,brief,terms) values($1,$2,$3,$4,$5) returning id",
        [u.org, u.id, title, brief, terms],
      );
    }),
  );
  app.post(
    "/api/intake/:id",
    member("edit", async (db, u, req) => {
      const id = z.uuid().parse(req.params.id);
      const action = z
        .discriminatedUnion("action", [
          z.strictObject({ action: z.literal("accept") }),
          z.strictObject({
            action: z.literal("decline"),
            reason: z.string().trim().min(1).max(500),
          }),
        ])
        .parse(req.body);
      const r = await one(
        db,
        "select * from contract_requests where org=$1 and id=$2 for update",
        [u.org, id],
      );
      check(r, "Request not found", 404);
      if (r.doc && action.action === "accept") return { id: r.doc };
      check(!r.reviewed, "Request already reviewed", 409);
      // Never insert a requester's free-text instructions into the agreement.
      const child =
        action.action === "accept"
          ? await create(db, u, { draft: { title: r.title, terms: r.terms } })
          : null;
      if (child) await log(db, child.id, u.email, "Accepted request", id);
      await db.query(
        "update contract_requests set reviewed=clock_timestamp(),reviewer=$2,reason=$3,doc=$4 where id=$1",
        [
          id,
          u.id,
          action.action === "decline" ? action.reason : null,
          child?.id,
        ],
      );
      return child ?? {};
    }),
  );
}
