import { after, before } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { app } from "../server/app.js";
import { pool, init, sha } from "../server/db.js";

const server = createServer(app);
export let url = "";
before(async () => {
  assert.match(process.env.DATABASE_URL ?? "", /_test$/);
  assert.equal(
    Boolean(
      process.env.SMTP_URL ||
      process.env.WEBHOOK_URL ||
      process.env.SEAL_PATH ||
      process.env.INTELLIGENCE_URL,
    ),
    false,
    "Use an isolated database and disable external integrations",
  );
  process.env.ALLOW_MULTIPLE_WORKSPACES = "true";
  await init();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = "http://127.0.0.1:" + (server.address() as { port: number }).port;
});
after(async () => {
  server.close();
  await pool.end();
});
export function browser() {
  let cookie = "";
  return async (path: string, data?: unknown, status = 200) => {
    const result = await fetch(url + "/api/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: process.env.APP_URL || "",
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
export const register = async () => {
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

// Compute this on the requesting side from the exact PDF returned over HTTP.
export async function reviewed(call: ReturnType<typeof browser>, path: string) {
  const { draft } = await call(path);
  return sha(await call("preview", draft));
}
