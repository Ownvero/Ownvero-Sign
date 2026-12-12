import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { browser, register, url } from "./http.js";
test("only workspace owners can change access, revoke sessions and restore membership", async () => {
  const owner = await register(),
    other = await register(),
    user = browser();
  const email = randomUUID() + "@example.org",
    password = randomUUID();
  const { key } = await owner("settings/invite", { role: "editor", email });
  await user("setup", { key, email, password, name: "Chris" });
  const member = (await user("workspace")).user.id;
  const viewer = { member, access: "viewer" };
  await other("settings/member", viewer, 404);
  await user("settings/member", viewer, 403);
  await owner("settings/member", { member, access: "owner" }, 400);
  await owner(
    "settings/member",
    { member: (await owner("workspace")).user.id, access: "suspended" },
    404,
  );
  await owner("settings/member", viewer);
  await user("workspace", undefined, 401);
  await user("login", { email, password });
  await user("documents", { draft: { title: "Disallowed" } }, 403);
  await owner("settings/member", { member, access: "suspended" });
  await user("workspace", undefined, 401);
  await user("login", { email, password }, 401);
  const state = await owner("workspace");
  assert.equal(
    state.members.find((m: { id: string }) => m.id === member).suspended,
    true,
  );
  assert.equal(state.memberEvents.length, 2);
  await owner("settings/member", { member, access: "editor" });
  await user("login", { email, password });
  assert.equal((await user("workspace")).memberEvents.length, 0);
  await user("documents", { draft: { title: "Authorised" } });
});

test("reject cross-origin JSON mutations and throttle repeated login attempts", async () => {
  const attempt = (origin: string) =>
    fetch(url + "/api/login", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{}",
    });
  assert.equal((await attempt("https://other.example.org")).status, 403);
  const origin = process.env.APP_URL || "";
  assert.equal((await attempt(origin)).status, 400);
  for (let i = 0; i < 50; i++) await attempt(origin);
  assert.equal((await attempt(origin)).status, 429);
});
