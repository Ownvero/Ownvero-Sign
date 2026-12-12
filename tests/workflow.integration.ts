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
