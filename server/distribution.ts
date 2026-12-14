import type { Express } from "express";
import { z } from "zod";
import { member, respond } from "./auth.js";
import {
  check,
  equal,
  getDoc,
  log,
  mac,
  memberSQL,
  one,
  origin,
  random,
  sha,
  tx,
  type DB,
} from "./db.js";
import {
  compile,
  privateDelivery,
  validateReady,
  type Draft,
  type User,
} from "../shared/model.js";
import { confirmReview, reviewedHash, links, route } from "./workflow.js";
import { checkPolicy } from "./assurance.js";
import { commitment } from "./evidence.js";
import { create } from "./drafts.js";
import { mailAvailable } from "./mailboxes.js";
import { render } from "./pdf.js";
const target = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(90)
    .regex(/^[^{}|*\[\]\r\n\u2028\u2029]+$/),
  email: z.email().toLowerCase().max(200),
});
const key = z.uuid();
const sample = { name: "Recipient", email: "recipient@example.org" };
const preview = async (draft: Draft) => ({
  bytes: (await render(compile(draft))).bytes,
  filename: "preview.pdf",
  mime: "application/pdf",
});
const tokenFor = (n: string) => n + "." + mac("form:" + n);
export async function formLink(db: DB, id: string) {
  const row = await one(
    db,
    "select nonce from forms where doc=$1 and expires>now()",
    [id],
  );
  return row ? origin + "/#/form/" + tokenFor(row.nonce) : undefined;
}
function personalise(draft: Draft, person: z.infer<typeof target>) {
  check(
    draft.parties.length === 1 && draft.parties[0].role === "signer",
    "Use a single signer for this action",
    400,
  );
  return {
    ...draft,
    parties: [{ ...draft.parties[0], ...person }],
    variables: { ...draft.variables, client: person.name },
    terms: { ...draft.terms, counterparty: person.name },
  };
}
async function issue(
  db: DB,
  u: User,
  parent: string,
  draft: Draft,
  person: z.infer<typeof target>,
  key: string,
  reviewed: string,
) {
  const { id } = await create(
    db,
    u,
    { draft: personalise(draft, person), parent },
    key,
  );
  const record = await getDoc(db, u, id);
  if (record.status === "Draft")
    await route(db, record, u.email, { revision: 1, reviewed });
  else confirmReview(reviewed, record.digest);
  return id;
}
export function distribution(app: Express) {
  app.post(
    [
      "/api/documents/:id/distribution-preview",
      "/api/documents/:id/batch",
      "/api/documents/:id/form",
      "/api/documents/:id/unpublish",
    ],
    member("edit", async (db, u, req) => {
      const id = key.parse(req.params.id),
        d = await getDoc(db, u, id);
      if (req.path.split("/").at(-1) === "unpublish") {
        await db.query("delete from forms where doc=$1", [id]);
        await log(db, id, u.email, "Closed form");
        return {};
      }
      check(
        d.status === "Draft" && !d.erase_at && d.revision === req.body.revision,
        "Reopen your saved draft",
        409,
      );
      if (req.path.endsWith("/distribution-preview"))
        return preview(
          personalise(
            d.draft,
            target.optional().parse(req.body.person) ?? sample,
          ),
        );
      if (req.path.endsWith("/batch")) {
        const body = z
          .object({
            key,
            recipients: z.array(target).min(1).max(20),
            reviewed: z.array(reviewedHash).min(1).max(20),
          })
          .parse(req.body);
        check(
          new Set(body.recipients.map((r) => r.email)).size ===
            body.recipients.length,
          "Remove duplicate recipients",
          400,
        );
        // getDoc locked this parent, serialising concurrent retries in this transaction.
        const batchKey = "batch:" + id + ":" + body.key;
        const digest = sha(
          JSON.stringify([d.revision, body.recipients, body.reviewed]),
        );
        const seen = await one(
          db,
          "select hash from requests where org=$1 and key=$2",
          [u.org, batchKey],
        );
        if (seen)
          check(
            seen.hash === digest,
            "Batch key already used with a different request",
            409,
          );
        else
          await db.query(
            "insert into requests(org,key,hash,doc) values($1,$2,$3,$4)",
            [u.org, batchKey, digest, id],
          );
        check(
          body.recipients.length === body.reviewed.length,
          "Review each individual copy",
          400,
        );
        const ids: string[] = [];
        for (const [i, recipient] of body.recipients.entries())
          ids.push(
            await issue(
              db,
              u,
              id,
              d.draft,
              recipient,
              "bulk:" + id + ":" + body.key + ":" + i,
              body.reviewed[i],
            ),
          );
        return { ids };
      }
      check(req.path.endsWith("/form"), "Unknown action", 404);
      const reviewed = reviewedHash.parse(req.body.reviewed);
      check(
        d.draft.assurance !== "member",
        "Member-only requests cannot be published publicly.",
        400,
      );
      check(
        !d.draft.deliverAt,
        "Clear scheduled delivery before publishing a public form.",
        400,
      );
      const test = personalise(d.draft, sample);
      await checkPolicy(db, d.org, test);
      const { bytes, pages } = await render(compile(test));
      validateReady(test, pages, await mailAvailable(db, d.org));
      confirmReview(reviewed, sha(bytes));
      const nonce = random();
      // Bind the exact saved revision, sample PDF and allowed substitutions to this publication.
      const binding = commitment(
        "form:" + id + ":" + d.revision + ":" + nonce,
        reviewed,
        d.draft,
      );
      await db.query(
        "insert into forms(doc,revision,nonce,expires,reviewed,binding) values($1,$2,$3,now()+interval '30 days',$4,$5) on conflict(doc) do update set nonce=excluded.nonce,revision=excluded.revision,expires=excluded.expires,reviewed=excluded.reviewed,binding=excluded.binding",
        [id, d.revision, nonce, reviewed, binding],
      );
      await log(
        db,
        id,
        u.email,
        "Published form",
        "Version " + d.revision + " · " + reviewed,
      );
      return { token: tokenFor(nonce) };
    }),
  );
  app.post(["/api/public/start", "/api/public/preview"], async (req, res) => {
    const input = target
      .extend({
        token: z.string().regex(/^[\w-]{43}\.[\w-]{43}$/),
        key,
        reviewed: reviewedHash.optional(),
      })
      .parse(req.body);
    const [nonce, tag] = input.token.split(".");
    const result = await tx(async (db) => {
      check(equal(tag, mac("form:" + nonce)), "Form unavailable", 410);
      const form = await one<{
        owner: string;
        id: string;
        draft: Draft;
        revision: number;
        reviewed: string;
        binding: string;
      }>(
        db,
        `select d.owner,d.id,v.draft,f.revision,f.reviewed,f.binding from forms f join docs d on d.id=f.doc join versions v on v.doc=f.doc and v.revision=f.revision where f.nonce=$1 and f.expires>now() and d.status='Draft' and d.erase_at is null for update of d,f`,
        [nonce],
      );
      check(
        form?.binding &&
          form.binding ===
            commitment(
              "form:" + form.id + ":" + form.revision + ":" + nonce,
              form.reviewed,
              form.draft,
            ),
        "Form unavailable. Ask the sender to review and republish.",
        410,
      );
      const owner = await one<User>(db, memberSQL + "where m.id=$1", [
        form.owner,
      ]);
      check(owner && !owner.suspended && owner.role !== "viewer");
      const person = { name: input.name, email: input.email };
      if (req.path.endsWith("/preview"))
        return preview(personalise(form.draft, person));
      check(req.path.endsWith("/start"), "Unknown action", 404);
      const id = await issue(
        db,
        owner,
        form.id,
        form.draft,
        person,
        "public:" + nonce + ":" + input.key,
        reviewedHash.parse(input.reviewed),
      );
      const d = await getDoc(db, owner, id);
      if (privateDelivery(d.draft)) {
        check(
          d.status === "In progress" && d.expires > new Date(),
          "Response already submitted",
          410,
        );
        return { queued: true };
      }
      const [entry] = await links(db, d, owner);
      check(entry, "Response already submitted", 410);
      return { url: entry.url };
    });
    respond(res, result);
  });
}
