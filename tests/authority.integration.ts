import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { browser } from "./http.js";
import { pool } from "../server/db.js";
import { Secret, TOTP } from "otpauth";
import { consume } from "../server/throttle.js";

test("concurrent limits span separate database connections without storing client addresses", async () => {
  const address = randomUUID();
  const dbs = await Promise.all([pool.connect(), pool.connect()]);
  try {
    const result = (
      await Promise.all(
        dbs.map(async (db) => {
          const calls = [];
          for (let i = 0; i < 20; i++)
            calls.push(await consume(db, "auth", address));
          return calls;
        }),
      )
    ).flat();
    assert.deepEqual(
      result.map((r) => r.totalHits).sort((a, b) => a - b),
      Array.from({ length: 40 }, (_, i) => i + 1),
    );
    assert.equal((await consume(dbs[0], "api", address)).totalHits, 1);
    assert.equal(
      (
        await pool.query(
          "select count(*) from rate_windows where bucket like $1",
          ["%" + address + "%"],
        )
      ).rows[0].count,
      "0",
    );
  } finally {
    for (const db of dbs) db.release();
  }
});

async function account(invite?: { key: string; email: string }) {
  const email = invite?.email ?? randomUUID() + "@example.org",
    password = randomUUID(),
    call = browser();
  await call("setup", {
    email,
    password,
    key: invite?.key ?? process.env.SETUP_KEY,
    name: "Quinn",
    workspace: "Woodworks",
  });
  const { secret } = await call("settings/factor", { password });
  const otp = new TOTP({ secret: Secret.fromBase32(secret) });
  const token = (offset = 0) =>
    otp.generate({ timestamp: Date.now() + offset * 30000 });
  const { recovery } = await call("settings/confirm", { code: token(-1) });
  const id = (await call("workspace")).user.id;
  return { id, email, password, call, recovery, token };
}

test("ownership transfer needs a fresh second factor and a local editor, revokes access and records both changes", async () => {
  const owner = await account(),
    outside = await account(),
    email = randomUUID() + "@example.org";
  const invite = await owner.call("settings/invite", { email, role: "editor" });
  const editor = await account({ key: invite.key, email });
  const path = "settings/transfer";
  const input = {
    password: owner.password,
    member: editor.id,
    code: owner.token(),
  };
  await owner.call(path, { ...input, member: outside.id }, 404);
  await owner.call(path, { ...input, password: randomUUID() }, 401);
  await owner.call(path, input);
  await editor.call("workspace", undefined, 401);
  await owner.call("workspace", undefined, 401);
  await editor.call("login", {
    email,
    password: editor.password,
    code: editor.token(),
  });
  const state = await editor.call("workspace");
  assert.equal(state.user.role, "owner");
  assert.deepEqual(
    state.memberEvents.map((e: { access: string }) => e.access),
    ["owner", "editor"],
  );
  assert.equal(
    state.members.filter((m: { role: string }) => m.role === "owner").length,
    1,
  );
});

test("lost password recovery requires both factors, consumes a code once and invalidates sessions", async () => {
  const a = await account(),
    guest = browser(),
    password = randomUUID();
  const body = {
    email: a.email,
    password,
    code: a.token(),
    recovery: a.recovery[0],
  };
  await guest("recover", { ...body, recovery: randomUUID() }, 401);
  await guest("recover", body);
  await a.call("workspace", undefined, 401);
  await guest("recover", { ...body, code: a.token(1) }, 401);
  await guest(
    "login",
    { email: a.email, password: a.password, code: a.token(1) },
    401,
  );
  await guest("login", { email: a.email, password, code: a.token(1) });
});
