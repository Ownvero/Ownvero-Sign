import { randomUUID, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { TOTP, Secret } from "otpauth";
import pg from "pg";

test("setup is single use under contention, invitations stay independent and account controls are scoped", async (t) => {
  const url = new URL(process.env.DATABASE_URL || "");
  assert.match(url.pathname, /_test$/);
  const schema = "sandbox_" + randomBytes(8).toString("hex");
  const parent = new pg.Pool({ connectionString: String(url) });
  await parent.query("create schema " + schema);
  t.after(async () => {
    await parent.query("drop schema " + schema + " cascade");
    await parent.end();
  });
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
  delete process.env.ALLOW_MULTIPLE_WORKSPACES;
  const { init, pool, origin } = await import("../server/db.js");
  await init();
  // Starting an identical build must not request exclusive locks on live agreement tables.
  const reader = await pool.connect();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await reader.query("begin");
    await reader.query("select id from docs limit 1");
    const shortWait = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Error("Identical startup blocked a live reader")),
        2500,
      );
    });
    await Promise.race([init(), shortWait]);
  } finally {
    clearTimeout(timer);
    await reader.query("rollback");
    reader.release();
  }
  const { app } = await import("../server/app.js");
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await pool.end();
  });
  await once(server, "listening");
  const base =
    "http://127.0.0.1:" + (server.address() as { port: number }).port + "/api/";
  const call = (path: string, body?: unknown, cookie = "") =>
    fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const cookie = (r: Response) =>
    r.headers.get("set-cookie")?.split(";")[0] || "";
  assert.deepEqual(await (await call("bootstrap")).json(), { setup: true });
  const p = {
    key: process.env.SETUP_KEY,
    password: randomUUID(),
    name: "Owner",
    workspace: "Studio",
  };
  const a = await Promise.all(
    ["a", "b"].map((email) =>
      call("setup", { ...p, email: email + "@example.org" }),
    ),
  );
  assert.deepEqual(a.map((r) => r.status).sort(), [200, 403]);
  const owner = cookie(a.find((r) => r.ok) as Response);
  assert.ok(owner);
  assert.deepEqual(await (await call("bootstrap")).json(), { setup: false });
  const email = a[0].ok ? "a@example.org" : "b@example.org";
  const invite = await (
    await call(
      "settings/invite",
      { email: "c@example.org", role: "editor" },
      owner,
    )
  ).json();
  const state = async (who: string) =>
    (await call("security", undefined, who)).json();
  let overview = await state(owner);
  assert.equal(overview.invites.length, 1);
  assert.equal(JSON.stringify(overview).includes(invite.key), false);
  assert.equal(
    (await call("settings/withdraw", { id: overview.invites[0].id }, owner))
      .status,
    200,
  );
  assert.equal(
    (await call("setup", { ...p, key: invite.key, email: "c@example.org" }))
      .status,
    403,
  );
  const second = await (
    await call(
      "settings/invite",
      { email: "c@example.org", role: "editor" },
      owner,
    )
  ).json();
  const editor = cookie(
    await call("setup", { ...p, key: second.key, email: "c@example.org" }),
  );
  assert.ok(editor);
  const other = cookie(await call("login", { email, password: p.password }));
  overview = await state(owner);
  assert.equal(overview.sessions.length, 2);
  const stale = overview.sessions.find((s: { current: boolean }) => !s.current);
  assert.equal(
    (await call("settings/end-session", { id: stale.id }, editor)).status,
    404,
  );
  assert.equal(
    (await call("settings/end-session", { id: stale.id }, owner)).status,
    200,
  );
  assert.equal((await call("workspace", undefined, other)).status, 401);
  const key = await (
    await call("settings/key", { scope: "read" }, owner)
  ).json();
  overview = await state(owner);
  assert.equal(overview.keys.length, 1);
  assert.equal((await state(editor)).keys.length, 0);
  assert.equal(JSON.stringify(overview).includes(key.key), false);
  assert.equal(
    (await call("settings/drop-key", { id: overview.keys[0].id }, owner))
      .status,
    200,
  );
  assert.equal(
    (
      await fetch(base + "workspace", {
        headers: { authorization: "Bearer " + key.key },
      })
    ).status,
    401,
  );
  assert.equal(
    (await call("login", { padding: "x".repeat(40000) })).status,
    413,
  );
  const setup = await (
    await call("settings/factor", { password: p.password }, owner)
  ).json();
  const code = new TOTP({ secret: Secret.fromBase32(setup.secret) }).generate();
  const { recovery } = await (
    await call("settings/confirm", { code }, owner)
  ).json();
  assert.equal(new Set(recovery).size, 8);
  const account = await state(owner);
  assert.equal(account.remaining, 8);
  assert.ok(!JSON.stringify(account).includes(recovery[0]));
  const login = () =>
    call("login", { email, password: p.password, code: recovery[0] });
  assert.deepEqual(
    (await Promise.all([login(), login()])).map((r) => r.status).sort(),
    [200, 401],
  );
  assert.equal((await call("workspace", undefined, owner)).status, 401);
});
