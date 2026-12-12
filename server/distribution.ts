import type { Express } from "express";
import { z } from "zod";
import { member } from "./auth.js";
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
  validateReady,
  type Draft,
  type User,
} from "../shared/model.js";
import { links, route } from "./workflow.js";
import { create } from "./drafts.js";
import { mailAvailable } from "./mailboxes.js";
import { render } from "./pdf.js";
const target = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(90)
    .regex(/^[^{}|\r\n]+$/),
  email: z.email().toLowerCase().max(200),
});
const key = z.uuid();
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
) {
  const { id } = await create(
    db,
    u,
    { draft: personalise(draft, person), parent },
    key,
  );
  const record = await getDoc(db, u, id);
  if (record.status === "Draft")
    await route(db, record, u.email, { revision: 1 });
  return id;
}
export function distribution(app: Express) {
  app.post(
    [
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
        d.status === "Draft" && d.revision === req.body.revision,
        "Reopen your saved draft",
        409,
      );
      if (req.path.split("/").at(-1) === "batch") {
        const body = z
          .object({ key, recipients: z.array(target).min(1).max(20) })
          .parse(req.body);
        check(
          new Set(body.recipients.map((r) => r.email)).size ===
            body.recipients.length,
          "Remove duplicate recipients",
          400,
        );
        // getDoc locked this parent, serialising concurrent retries in this transaction.
        const batchKey = "batch:" + id + ":" + body.key;
        const digest = sha(JSON.stringify([d.revision, body.recipients]));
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
            ),
          );
        return { ids };
      }
      const test = personalise(d.draft, {
        name: "Recipient",
        email: "recipient@example.org",
      });
      validateReady(
        test,
        (await render(compile(test))).pages,
        await mailAvailable(db, d.org),
      );
      const nonce = random();
      await db.query(
        "insert into forms values($1,$2,$3,now()+interval '30 days') on conflict(doc) do update set nonce=excluded.nonce,revision=excluded.revision,expires=excluded.expires",
        [id, d.revision, nonce],
      );
      await log(db, id, u.email, "Published form", "Version " + d.revision);
      return { token: tokenFor(nonce) };
    }),
  );
  app.post("/api/public/start", async (req, res) => {
    const input = target
      .extend({ token: z.string().regex(/^[\w-]{43}\.[\w-]{43}$/), key })
      .parse(req.body);
    const [nonce, tag] = input.token.split(".");
    const result = await tx(async (db) => {
      check(equal(tag, mac("form:" + nonce)), "Form unavailable", 410);
      const form = await one<{ owner: string; id: string; draft: Draft }>(
        db,
        `select d.owner,d.id,v.draft from forms f join docs d on d.id=f.doc join versions v on v.doc=f.doc and v.revision=f.revision where f.nonce=$1 and f.expires>now() for update of d`,
        [nonce],
      );
      check(form, "Form unavailable", 410);
      const owner = await one<User>(db, memberSQL + "where m.id=$1", [
        form.owner,
      ]);
      check(owner && !owner.suspended && owner.role !== "viewer");
      const id = await issue(
        db,
        owner,
        form.id,
        form.draft,
        { name: input.name, email: input.email },
        "public:" + nonce + ":" + input.key,
      );
      const d = await getDoc(db, owner, id);
      const [entry] = await links(db, d, owner);
      check(entry, "Response already submitted", 410);
      return { url: entry.url };
    });
    res.json(result);
  });
}
