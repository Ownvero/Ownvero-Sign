import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";

test("the scheduled worker rejects missing or incorrect credentials before touching PostgreSQL", async (t) => {
  const secret = randomBytes(32).toString("hex");
  // This file runs in an isolated test process. Never run jobs on the application database.
  delete process.env.DATABASE_URL;
  delete process.env.CRON_SECRET;
  delete process.env.VERCEL_ENV;
  process.env.SECRET = randomBytes(32).toString("hex");
  process.env.APP_URL = "https://example.test";
  const { default: handler } = await import("../api/ownvero-sign.js");
  const server = createServer(handler).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/cron`;
  const call = (value: string, method = "GET") =>
    fetch(url, { method, headers: { authorization: `Bearer ${value}` } });
  assert.equal((await call("undefined")).status, 401);
  process.env.CRON_SECRET = "weak";
  assert.equal((await call("weak")).status, 401);
  process.env.CRON_SECRET = secret;
  assert.equal((await call(secret, "POST")).status, 405);
  const denied = await call(`${secret}x`);
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("cache-control") || "", /no-store/);
  const error = await call(secret);
  assert.equal(error.status, 503);
  assert.equal((await error.text()).includes("DATABASE_URL"), false);
});

test("the platform maps API, worker, embedded page and health to the same packaged runtime", async () => {
  const { readFile } = await import("node:fs/promises");
  const config = JSON.parse(await readFile("vercel.json", "utf8"));
  assert.equal(config.outputDirectory, "dist/web");
  assert.equal(config.crons[0].path, "/api/cron");
  assert.equal(config.crons[0].schedule, "* * * * *");
  for (const source of ["/api/:path*", "/health", "/embed"]) {
    assert(
      config.rewrites.some(
        (r: { source: string; destination: string }) =>
          r.source === source && r.destination === "/api/ownvero-sign",
      ),
    );
  }
  const { matchesGlob } = await import("node:path");
  for (const path of [
    "server/schema.sql",
    "server/mailboxes.sql",
    "server/oidc.sql",
    "assets/NotoSans-Regular.ttf",
    "assets/NotoSans-Bold.ttf",
    "assets/GreatVibes-Regular.ttf",
    "dist/web/index.html",
  ]) {
    assert(
      matchesGlob(path, config.functions["api/ownvero-sign.ts"].includeFiles),
      path,
    );
  }
});
