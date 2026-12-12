import { test, after, before } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { app } from "../server/app.js";
import { pool, init } from "../server/db.js";
import { draftSchema, consent } from "../shared/model.js";
const server = createServer(app);
let url = "";
before(async () => {
  assert.match(process.env.DATABASE_URL ?? "", /_test$/);
  await init();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
after(async () => {
  server.close();
  await pool.end();
});
function browser() {
  let cookie = "";
  return async (path: string, data?: unknown, status = 200) => {
    const result = await fetch(url + "/api/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: process.env.APP_URL!,
        cookie,
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    cookie = result.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const body = result.headers
      .get("content-type")
      ?.includes("application/json")
      ? await result.json()
      : Buffer.from(await result.arrayBuffer());
    assert.equal(
      result.status,
      status,
      path + " " + JSON.stringify(body).slice(0, 160),
    );
    return body;
  };
}
const register = async () => {
  const call = browser();
  await call("setup", {
    key: process.env.SETUP_KEY,
    name: "Rae",
    email: randomUUID() + "@example.org",
    password: randomUUID(),
    workspace: "Test Office",
  });
  return call;
};
test("isolate organisations and reject stale autosaves or anonymous reads", async () => {
  const a = await register(),
    b = await register(),
    draft = draftSchema.parse({ title: "Confidential" });
  const { id } = await a("documents", { draft });
  await b("documents/" + id, undefined, 404);
  await browser()("documents/" + id, undefined, 401);
  await a("documents/" + id + "/save", {
    revision: 1,
    draft: { ...draft, title: "Approved version" },
  });
  await a("documents/" + id + "/save", { revision: 1, draft }, 409);
  assert.equal((await a("documents/" + id)).versions.length, 2);
  assert.equal((await b("workspace")).documents.length, 0);
});
const party = (name: string, role = "signer") => ({
  name,
  email: name + "@example.org",
  order: 1,
  role,
  otp: false,
});
const fromLink = (s: string) => s.split("/").at(-1)!;
test("freeze, approve, send, sign concurrently, reject replay and renew without changing PDF", async () => {
  const sender = await register(),
    visitor = browser();
  const draft = draftSchema.parse({
    title: "Work agreement",
    body: "Services français\n---\nΥπηρεσίες",
    parties: [party("rae", "approver"), party("lee"), party("jay")],
  });
  const { id } = await sender("documents", { draft }),
    path = "documents/" + id;
  await sender(path + "/route", { revision: 1 });
  const doc = await sender(path);
  assert.equal(doc.status, "In review");
  assert.equal(doc.links.length, 1);
  const token = fromLink(doc.links[0].url);
  const review = await visitor("recipient/open", { token });
  assert.equal(review.digest, doc.digest);
  await sender(path + "/save", { revision: 1, draft }, 409);
  await sender(path + "/send", {}, 409);
  const accept = {
    consent,
    digest: doc.digest,
    mark: "Rae",
    answers: {},
    token,
  };
  await visitor("recipient/act", { ...accept, consent: "" }, 400);
  await visitor("recipient/act", accept);
  await visitor("recipient/act", accept, 410);
  await sender(path + "/send", {});
  const sent = await sender(path);
  assert.equal(sent.links.length, 2);
  const actions = sent.links.map((l: { url: string; index: number }) => ({
    ...accept,
    token: fromLink(l.url),
    mark: draft.parties[l.index].name,
  }));
  await visitor(
    "recipient/act",
    { ...actions[0], digest: "0".repeat(64) },
    409,
  );
  await Promise.all(actions.map((a: unknown) => browser()("recipient/act", a)));
  await visitor("recipient/act", actions[0], 410);
  const final = await sender(path);
  assert.equal(final.status, "Completed");
  assert.equal(
    final.events.filter((e: { event: string }) => e.event === "Completed")
      .length,
    1,
  );
  const pdf = await sender(path + "/file/final");
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  await sender(path + "/terms", { ...draft.terms, end: "2030-01-01" });
  assert.deepEqual(pdf, await sender(path + "/file/final"));
  assert.equal(
    (await sender(path + "/file/proof")).payload.includes(final.fingerprint),
    true,
  );
});
