import { check, getDoc, log, one, sha, type DB } from "./db.js";
import { draftSchema, type User } from "../shared/model.js";
import { z } from "zod";
export async function version(db: DB, id: string) {
  await db.query(
    "insert into versions(doc,revision,draft) select id,revision,draft from docs where id=$1",
    [id],
  );
}
export async function create(db: DB, u: User, input: unknown, key?: string) {
  const { draft, parent } = z
    .strictObject({ draft: draftSchema, parent: z.uuid().optional() })
    .parse(input);
  if (parent) await getDoc(db, u, parent);
  const digest = sha(JSON.stringify({ draft, parent }));
  if (key) {
    z.string().min(8).max(120).parse(key);
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [u.org + key]);
    const found = await one(
      db,
      "select * from requests where org=$1 and key=$2",
      [u.org, key],
    );
    if (found) {
      check(found.hash === digest, "Idempotency key already used", 409);
      return { id: found.doc };
    }
  }
  const { id } = await one(
    db,
    "insert into docs(org,owner,draft,terms,parent) values($1,$2,$3,$4,$5) returning id",
    [u.org, u.id, draft, draft.terms, parent],
  );
  if (key)
    await db.query("insert into requests values($1,$2,$3,$4)", [
      u.org,
      key,
      digest,
      id,
    ]);
  await version(db, id);
  await log(db, id, u.email, "Created", parent ? "Related to " + parent : "");
  return { id };
}
