import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";

test("offline recovery checks credentials and rewraps atomically only on the named, drained database", async (t) => {
  const url = new URL(process.env.DATABASE_URL || "");
  const name = url.pathname.slice(1);
  assert.match(name, /_test$/);
  const schema = "recovery_" + randomBytes(8).toString("hex");
  const parent = new pg.Pool({ connectionString: url.href });
  await parent.query("create schema " + schema);
  t.after(async () => {
    await parent.query("drop schema " + schema + " cascade");
    await parent.end();
  });
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
  const secret = () => randomBytes(32).toString("hex");
  const first = secret(),
    next = secret();
  process.env.ENCRYPTION_KEYS = first;
  process.env.EVIDENCE_SEED = secret();
  const { pool, init, encrypt, decrypt, sha, mac } =
    await import("../server/db.js");
  t.after(() => pool.end());
  await init();
  const { reconcile } = await import("../scripts/reconcile.js");
  const before = encrypt("first-factor");
  await pool.query(
    "with org as (insert into spaces(name) values ('recovery') returning id) insert into members(org,name,email,password,role,mfa,pending) select id,'Test','test@example.org','unused','owner',$1,$2 from org",
    [before, encrypt("second-factor")],
  );
  assert.equal((await reconcile()).credentials, 2);
  process.env.ENCRYPTION_KEYS = next + "," + first;
  await assert.rejects(reconcile("wrong_name"));
  await pool.query("insert into jobs(payload) values($1)", [
    encrypt("waiting"),
  ]);
  await assert.rejects(reconcile(name));
  await pool.query("delete from jobs");
  await pool.query("update members set pending='corrupt'");
  await assert.rejects(reconcile(name));
  const stored = async () =>
    (await pool.query("select mfa,pending from members")).rows[0];
  assert.equal((await stored()).mfa, before);
  await pool.query("update members set pending=$1", [encrypt("pending")]);
  assert.equal((await reconcile(name)).rewrapped, 1);
  process.env.ENCRYPTION_KEYS = next;
  assert.equal(decrypt((await stored()).mfa), "first-factor");
  assert.throws(() => decrypt(before));
  assert.equal((await reconcile()).rewrapped, 0);
  const { id } = (
    await pool.query(
      "insert into docs(org,owner,draft,terms) select org,id,'{}','{}' from members returning id",
    )
  ).rows[0];
  const original = randomUUID();
  const data = Buffer.from("unchanged bytes");
  const digest = sha(data);
  const tag = mac(
    "original:" +
      JSON.stringify([id, original, 1, "terms.pdf", "pdf", digest, true]),
  );
  await pool.query(
    "insert into originals(id,doc,revision,name,kind,sha,bytes,preserved,authority) values ($1,$2,1,'terms.pdf','pdf',$3,$4,true,$5)",
    [original, id, digest, data, tag],
  );
  assert.equal((await reconcile()).originals, 1);
  await pool.query("update originals set name='different.pdf'");
  await assert.rejects(reconcile());
  await pool.query("update originals set name='terms.pdf',bytes='changed'");
  await assert.rejects(reconcile());
});
