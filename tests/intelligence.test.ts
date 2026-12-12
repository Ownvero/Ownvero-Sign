import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { draftSchema } from "../shared/model.js";
const target = process.env.INTELLIGENCE_TEST_URL;
if (target) {
  assert.equal(new URL(target).pathname, "/pactora_intelligence_test");
  process.env.DATABASE_URL = target;
}
const { extract, compare, modelReview, modelConfig, findLines, intelligence } =
  await import("../server/intelligence.js");
const { pool, sha } = await import("../server/db.js");
const input =
  "## Delivery\nSupplier shall deliver by 2027-06-10.\n\n[image:0]\nPay by 31 February 2028.\nRenewal 2 October 2029.\nSupplier must report monthly.";
test("offline review retains source references and rejects impossible dates", () => {
  const rows = extract(input);
  assert.deepEqual(
    rows.map((r) => r.line),
    [2, 6, 7],
  );
  assert.equal(rows[0].due, "2027-06-10");
  assert.equal(rows[1].due, "2029-10-02");
  assert.equal(rows[2].due, "");
  assert.deepEqual(
    findLines(input, "SUPPLIER").map((l) => l.line),
    [2, 7],
  );
  assert.deepEqual(
    compare("A\nB\nB", "B\nC").removed.map((row) => row.line),
    [1, 3],
  );
});
test("only configured endpoints receive individually authorised requests, and every finding cites existing source text", async (t) => {
  process.env.INTELLIGENCE_MODEL = "fixture";
  process.env.INTELLIGENCE_URL = "http://example.org/model";
  assert.equal(modelConfig(), null);
  process.env.INTELLIGENCE_URL = "http://127.0.0.1:9999/v1/chat/completions";
  const config = modelConfig();
  assert.ok(config);
  let count = 0;
  let line = 2;
  t.mock.method(globalThis, "fetch", async (url: string, req: RequestInit) => {
    assert.equal(String(url), process.env.INTELLIGENCE_URL);
    assert.equal(req.redirect, "error");
    assert.equal(JSON.parse(String(req.body)).tools, undefined);
    count++;
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify([
              { line, text: "Delivery needs confirmation." },
            ]),
          },
        },
      ],
    });
  });
  await assert.rejects(modelReview(input, "summary", "", false, config));
  assert.equal(count, 0);
  const result = await modelReview(input, "summary", "", true, config);
  assert.equal(result[0].source, "Supplier shall deliver by 2027-06-10.");
  line = 4;
  await assert.rejects(modelReview(input, "summary", "", true, config));
  line = 430;
  await assert.rejects(modelReview(input, "summary", "", true, config));
});

test(
  "workspace review is read-only, scoped and rejects unsolicited model calls",
  { skip: !target },
  async (t) => {
    const app = express();
    app.use(express.json());
    intelligence(app);
    app.use(
      (
        error: Error & { status?: number },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.sendStatus(error.status || 400);
      },
    );
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const [a, b] = (
      await pool.query(
        "insert into spaces(name) values('A'),('B') returning id",
      )
    ).rows.map((r) => r.id);
    const raw = randomUUID();
    const user = (
      await pool.query(
        "insert into members(org,name,email,password,role) values($1,'Test',$2,'disabled','viewer') returning id",
        [a, `${raw}@example.org`],
      )
    ).rows[0].id;
    const doc = (
      await pool.query(
        "insert into docs(org,owner,draft,terms) values($1,$2,$3,'{}') returning id",
        [a, user, draftSchema.parse({ title: "Proposal", body: input })],
      )
    ).rows[0].id;
    await pool.query("insert into sessions(hashed,member) values($1,$2)", [
      sha(raw),
      user,
    ]);
    t.after(async () => {
      server.close();
      await pool.query("delete from sessions where member=$1", [user]);
      await pool.query("delete from docs where id=$1", [doc]);
      await pool.query("delete from members where id=$1", [user]);
      await pool.query("delete from spaces where id in ($1,$2)", [a, b]);
      await pool.end();
    });
    const local = globalThis.fetch;
    let sends = 0;
    t.mock.method(globalThis, "fetch", async () => {
      sends++;
      throw Error();
    });
    const post = (body: object) =>
      local(`http://127.0.0.1:${address.port}/api/intelligence/${doc}`, {
        method: "POST",
        headers: {
          cookie: `pactora=${raw}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const review = await (await post({ mode: "review" })).json();
    assert.equal(review.provider, null);
    assert.equal(review.editable, false);
    assert.equal(review.total, 3);
    const body = {
      mode: "model",
      action: "summary",
      query: "",
      consent: true,
      fingerprint: review.fingerprint,
    };
    assert.equal((await post(body)).status, 403);
    await pool.query("update members set role='owner' where id=$1", [user]);
    assert.equal((await post({ ...body, consent: false })).status, 400);
    assert.equal((await post({ ...body, fingerprint: "stale" })).status, 409);
    await pool.query("update members set org=$2 where id=$1", [user, b]);
    assert.equal((await post({ mode: "review" })).status, 404);
    assert.equal(
      (await pool.query("select * from tasks where doc=$1", [doc])).rowCount,
      0,
    );
    assert.equal(sends, 0);
  },
);
