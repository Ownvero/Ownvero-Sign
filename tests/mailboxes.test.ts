import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { once } from "node:events";

const target = process.env.MAILBOX_TEST_URL;
if (target) {
  assert.equal(new URL(target).pathname, "/ownvero_sign_mail_test");
  process.env.DATABASE_URL = target;
}
process.env.SECRET = randomBytes(32).toString("hex");
for (const name of ["GOOGLE", "MICROSOFT"]) {
  process.env[`${name}_CLIENT_ID`] = "fixture";
  process.env[`${name}_CLIENT_SECRET`] = "fixture-secret";
}
const { mailboxes, authorization, deliverMailbox, sendMessage } =
  await import("../server/mailboxes.js");
const { pool, sha, decrypt } = await import("../server/db.js");
const message = {
  to: "someone@example.org",
  subject: "Review",
  text: "Please review.",
  messageId: "<opaque@example.org>",
  attachments: [
    { filename: "agreement.pdf", content: Buffer.from("local PDF fixture") },
  ],
};

test("OAuth URL binds S256 to the verifier and requests delegated send only", () => {
  const verifier = randomBytes(32).toString("base64url");
  for (const provider of ["google", "microsoft"] as const) {
    const url = new URL(authorization(provider, "bound-state", verifier));
    assert.equal(
      url.searchParams.get("code_challenge"),
      createHash("sha256").update(verifier).digest("base64url"),
    );
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("state"), "bound-state");
    assert.match(
      url.searchParams.get("scope") || "",
      provider === "google" ? /gmail\.send/ : /Mail\.Send/,
    );
    assert.equal(url.searchParams.has("client_secret"), false);
  }
});
test("MIME mail is encoded for each API and failed submissions are not acknowledged", async (t) => {
  for (const provider of ["google", "microsoft"] as const) {
    let payload = "";
    t.mock.method(
      globalThis,
      "fetch",
      async (url: string, request: RequestInit) => {
        assert.match(
          url,
          provider === "google"
            ? /gmail\.googleapis\.com/
            : /graph\.microsoft\.com/,
        );
        payload = String(request.body);
        return new Response("{}", {
          status: provider === "google" ? 200 : 202,
        });
      },
    );
    await sendMessage(provider, "sender@example.org", "token", message);
    const body = Buffer.from(
      provider === "google" ? JSON.parse(payload).raw : payload,
      "base64",
    ).toString();
    assert.match(body, /agreement\.pdf/);
    assert.match(body, /someone@example.org/);
    assert.match(body, /opaque@example.org/);
    t.mock.restoreAll();
  }
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("provider secret", { status: 401 }),
  );
  await assert.rejects(
    sendMessage("google", "sender@example.org", "token", message),
    /reconnect/i,
  );
});

test(
  "owner OAuth state is browser bound, one-use and tenant scoped. Refresh tokens rotate and disconnect clears local authority",
  { skip: !target },
  async (t) => {
    await pool.query(await readFile("server/mailboxes.sql", "utf8"));
    const app = express();
    app.use(express.json());
    mailboxes(app);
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
    const base = `http://127.0.0.1:${address.port}`;
    const raw = randomBytes(16).toString("hex");
    const org = (
      await pool.query(
        "insert into spaces(name) values('Fixture') returning id",
      )
    ).rows[0].id;
    const user = (
      await pool.query(
        "insert into members(org,name,email,password,role) values($1,'Owner',$2,'disabled','editor') returning id",
        [org, `${raw}@example.org`],
      )
    ).rows[0].id;
    await pool.query("insert into sessions(hashed,member) values($1,$2)", [
      sha(raw),
      user,
    ]);
    const doc = (
      await pool.query(
        "insert into docs(org,owner,draft,terms) values ($1,$2,'{}','{}') returning id",
        [org, user],
      )
    ).rows[0].id;
    t.after(async () => {
      server.close();
      for (const table of ["mailbox_states", "mailboxes", "docs"])
        await pool.query(`delete from ${table} where org=$1`, [org]);
      await pool.query("delete from sessions where member=$1", [user]);
      await pool.query("delete from members where org=$1", [org]);
      await pool.query("delete from spaces where id=$1", [org]);
      await pool.end();
    });
    const local = globalThis.fetch;
    const start = () =>
      local(`${base}/api/mailboxes/start`, {
        method: "POST",
        body: JSON.stringify({ provider: "google", consent: true }),
        headers: {
          cookie: `ownvero_sign=${raw}`,
          "content-type": "application/json",
        },
      });
    assert.equal((await start()).status, 403);
    await pool.query("update members set role='owner' where id=$1", [user]);
    const request = await start();
    const { url } = await request.json();
    const state = new URL(url).searchParams.get("state");
    const cookie = request.headers.get("set-cookie")?.split(";")[0] || "";
    const callback = (c: string) =>
      local(`${base}/api/mailboxes/callback/google?code=test&state=${state}`, {
        headers: { cookie: c },
        redirect: "manual",
      });
    let exchanges = 0,
      refreshes = 0,
      sends = 0,
      revoke = false,
      refuse = false;
    t.mock.method(
      globalThis,
      "fetch",
      async (path: string, init: RequestInit) => {
        if (path.endsWith("/token")) {
          if (String(init.body).includes("grant_type=refresh_token"))
            refreshes++;
          else exchanges++;
          return Response.json({
            access_token: "private-token",
            refresh_token: refreshes ? "private-rotated" : "private-refresh",
            expires_in: refreshes ? 3600 : 1,
            scope: path.includes("microsoftonline")
              ? "Mail.Send User.Read"
              : "https://www.googleapis.com/auth/gmail.send",
          });
        }
        if (path.includes("/me?$select="))
          return Response.json({ mail: "office@example.org" });
        if (path.endsWith("/sendMail"))
          return new Response(null, { status: 202 });
        if (path.endsWith("/userinfo"))
          return Response.json({
            email_verified: true,
            email: "owner@example.org",
          });
        if (path.endsWith("/revoke")) revoke = true;
        if (path.endsWith("/send")) {
          sends++;
          if (refuse) return new Response("private error", { status: 429 });
        }
        return Response.json({});
      },
    );
    await callback("");
    assert.equal(exchanges, 0);
    await local(
      `${base}/api/mailboxes/callback/microsoft?code=test&state=${state}`,
      { headers: { cookie }, redirect: "manual" },
    );
    assert.equal(exchanges, 0);
    await pool.query(
      "update sessions set expires=now()-interval '1 second' where member=$1",
      [user],
    );
    await callback(cookie);
    assert.equal(exchanges, 0);
    await pool.query(
      "update sessions set expires=now()+interval '1 hour' where member=$1",
      [user],
    );
    await callback(cookie);
    await callback(cookie);
    assert.equal(exchanges, 1);
    const persisted = (
      await pool.query("select * from mailboxes where org=$1", [org])
    ).rows;
    assert.equal(persisted.length, 1);
    assert.ok(!JSON.stringify(persisted).includes("private-"));
    await pool.query(
      "update mailboxes set address='other@example.org' where org=$1",
      [org],
    );
    await assert.rejects(deliverMailbox(doc, message));
    assert.equal(sends, 0);
    await pool.query(
      "update mailboxes set address='owner@example.org' where org=$1",
      [org],
    );
    const deliveries = await Promise.all([
      deliverMailbox(doc, message),
      deliverMailbox(doc, message),
    ]);
    assert.deepEqual(deliveries, [true, true]);
    assert.equal(refreshes, 1);
    assert.equal(sends, 2);
    const row = async () =>
      (
        await pool.query(
          "select credentials,issue from mailboxes where org=$1",
          [org],
        )
      ).rows[0];
    assert.match(decrypt((await row()).credentials), /private-rotated/);
    refuse = true;
    await assert.rejects(deliverMailbox(doc, message), /failed/i);
    assert.match((await row()).issue, /Delivery failed/);
    assert.ok(!(await row()).issue.includes("private error"));
    refuse = false;
    delete process.env.GOOGLE_CLIENT_SECRET;
    await assert.rejects(deliverMailbox(doc, message));
    process.env.GOOGLE_CLIENT_SECRET = "fixture-secret";
    assert.equal(await deliverMailbox(doc, message), true);
    assert.equal((await row()).issue, null);
    const reset = await local(`${base}/api/mailboxes/disconnect`, {
      method: "POST",
      headers: { cookie: `ownvero_sign=${raw}`, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(reset.status, 200);
    assert.ok(revoke);
    assert.equal(await deliverMailbox(doc, message), false);
    const ms = await local(`${base}/api/mailboxes/start`, {
      method: "POST",
      body: JSON.stringify({ provider: "microsoft", consent: true }),
      headers: { cookie: `ownvero_sign=${raw}`, "content-type": "application/json" },
    });
    const appUrl = new URL((await ms.json()).url);
    const msCookie = ms.headers.get("set-cookie")?.split(";")[0] || "";
    const done = await local(
      `${base}/api/mailboxes/callback/microsoft?code=test&state=${appUrl.searchParams.get("state")}`,
      { headers: { cookie: msCookie }, redirect: "manual" },
    );
    assert.equal(done.headers.get("location"), "/#/Settings");
    assert.equal(await deliverMailbox(doc, message), true);
    const status = await local(`${base}/api/mailboxes`, {
      headers: { cookie: `ownvero_sign=${raw}` },
    });
    assert.deepEqual((await status.json()).connected, {
      address: "office@example.org",
      provider: "microsoft",
      issue: null,
    });
  },
);
