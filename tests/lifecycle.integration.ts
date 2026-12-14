import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { browser, register } from "./http.js";
import { sha } from "../server/db.js";
import { consent, draftSchema, emptyTerms } from "../shared/model.js";

type Call = ReturnType<typeof browser>;
async function invite(owner: Call, role: "editor" | "viewer") {
  const email = randomUUID() + "@example.org";
  const { key } = await owner("settings/invite", { role, email });
  const client = browser();
  await client("setup", {
    key,
    name: "Test member",
    email,
    password: randomUUID(),
  });
  return { client, user: (await client("workspace")).user };
}
const terms = {
  ...emptyTerms,
  kind: "Service",
  counterparty: "Haven Studio",
  value: "1000.00",
  department: "Finance",
  risk: "High",
};
const signer = {
  name: "Alex Cole",
  email: "alex@example.org",
  role: "signer",
  order: 1,
  otp: false,
};
test("requests stay in the workspace and can become a single draft only after editorial review", async () => {
  const a = await register(),
    b = await register(),
    { client: v } = await invite(a, "viewer");
  const req = {
    title: "Maintenance",
    brief: "Replace filters annually",
    terms,
  };
  const { id } = await v("intake", req);
  assert.equal((await b("intake")).length, 0);
  const path = "intake/" + id;
  await b(path, { action: "accept" }, 404);
  await v(path, { action: "accept" }, 403);
  const [r1, r2] = await Promise.all([
    a(path, { action: "accept" }),
    a(path, { action: "accept" }),
  ]);
  assert.equal(r1.id, r2.id);
  assert.equal((await a("workspace")).documents.length, 1);
  const doc = await a("documents/" + r1.id);
  assert.equal(doc.draft.body, "");
  assert.equal(doc.draft.terms.department, "Finance");
  assert.equal(doc.events[0].event, "Accepted request");
  assert.equal((await v("intake"))[0].doc, r1.id);
  await a(path, { action: "decline", reason: "Replaced" }, 409);
  const other = await v("intake", req);
  await a("intake/" + other.id, { action: "decline", reason: "Replaced" });
  await a("intake/" + other.id, { action: "accept" }, 409);
  assert.equal(
    (await v("intake")).find((r: { id: string }) => r.id === other.id).reason,
    "Replaced",
  );
});
test("workspace approval binds reviewer, rule, revision, routing and reviewed PDF, including release", async () => {
  const owner = await register(),
    { client: reviewer, user } = await invite(owner, "editor"),
    { client: viewer } = await invite(owner, "viewer"),
    other = await register();
  const draft = draftSchema.parse({
    title: "Care agreement",
    body: "Support",
    parties: [
      signer,
      { ...signer, email: "pat@example.org", role: "approver" },
    ],
    terms,
  });
  const { id } = await owner("documents", { draft }),
    path = "documents/" + id;
  const reviewed = sha(await owner("preview", draft));
  const rule = {
    name: "Finance check",
    kind: "service",
    department: "finance",
    risk: "Medium",
    currency: "GBP",
    minimum: "1000.00",
    reviewer: user.id,
  };
  await reviewer("policies", rule, 403);
  await other("policies", rule, 400);
  const { id: policy } = await owner("policies", rule);
  const decision = { policy, reviewed, revision: 1, decision: "approve" };
  await owner(path + "/route", { reviewed, revision: 1 }, 409);
  await owner(path + "/policy", decision, 403);
  await viewer(path + "/policy", decision, 403);
  await other(path + "/policy", decision, 404);
  await reviewer(
    path + "/policy",
    { ...decision, reviewed: "a".repeat(64) },
    409,
  );
  await reviewer(path + "/policy", decision);
  await reviewer(path + "/policy", decision, 409);
  const changed = {
    ...draft,
    parties: [{ ...signer, email: "other@example.org" }, draft.parties[1]],
  };
  await owner(path + "/save", { draft: changed, revision: 1 });
  await owner(path + "/route", { reviewed, revision: 2 }, 409);
  await reviewer(path + "/policy", decision, 409);
  await reviewer(path + "/policy", { ...decision, revision: 2 });
  await owner(path + "/route", { reviewed, revision: 2 });
  const doc = await owner(path);
  assert.equal(doc.status, "In review");
  await browser()("recipient/act", {
    token: doc.links[0].url.split("/").at(-1),
    consent,
    digest: doc.digest,
    mark: "Pat",
    answers: {},
  });
  await owner("settings/member", { member: user.id, access: "suspended" });
  await owner(path + "/send", { reviewed }, 409);
  await owner("policies/" + policy + "/retire", {});
  await owner(path + "/send", { reviewed });
  assert.equal((await owner(path)).status, "In progress");
});
test("portfolio review rejects stale or cross-workspace changes. Changes leave signed bytes intact", async () => {
  const a = await register(),
    b = await register(),
    { client: v } = await invite(a, "viewer");
  const draft = draftSchema.parse({
    title: "Maintenance",
    body: "Support",
    parties: [signer],
    terms,
  });
  const reviewed = sha(await a("preview", draft));
  const docs: string[] = [];
  for (let i = 0; i < 2; i++) {
    const { id } = await a("documents", { draft });
    const path = "documents/" + id;
    await a(path + "/route", { reviewed, revision: 1 });
    const doc = await a(path);
    await browser()("recipient/act", {
      token: doc.links[0].url.split("/").at(-1),
      consent,
      digest: doc.digest,
      mark: "Alex Cole",
      answers: {},
    });
    docs.push(id);
  }
  const path = "documents/" + docs[0],
    pdf = await a(path + "/file/final");
  const change = { docs, operation: "notice", notice: 45 };
  await v("portfolio", change, 403);
  await b("portfolio", change, 404);
  const plan = await a("portfolio", change);
  assert.equal(plan.rows.length, 2);
  await a(path + "/terms", { ...terms, notice: 15 });
  await a("portfolio", { ...change, reviewed: plan.digest }, 409);
  assert.equal((await a("documents/" + docs[1])).terms.notice, 30);
  const { digest } = await a("portfolio", change);
  await a("portfolio", { ...change, notice: 99, reviewed: digest }, 409);
  await a("portfolio", { ...change, reviewed: digest });
  await a("portfolio", { ...change, reviewed: digest }, 409);
  for (const id of docs)
    assert.equal((await a("documents/" + id)).terms.notice, 45);
  const arch = { docs, operation: "archive" };
  await a("portfolio", {
    ...arch,
    reviewed: (await a("portfolio", arch)).digest,
  });
  assert.ok((await a(path)).archived);
  const linked = await a(path + "/change", {
    kind: "Extension",
    effective: "2030-01-31",
    text: "Extend by twelve months.",
    key: randomUUID(),
  });
  const child = await a("documents/" + linked.id);
  assert.equal(child.parent, docs[0]);
  assert.equal(child.status, "Draft");
  assert.ok(child.draft.body.includes(sha(pdf)));
  assert.deepEqual(await a(path + "/file/final"), pdf);
});
test("negotiation guests see only a selected passage and cannot edit, vote or revive a superseded room", async () => {
  const a = await register(),
    b = await register(),
    g = browser(),
    { client: v } = await invite(a, "viewer");
  const excerpt = "Support for 12 months.";
  const draft = draftSchema.parse({
    title: "Private",
    body: excerpt + "\nPrivate staff note",
    parties: [signer],
    terms,
  });
  const { id } = await a("documents", { draft }),
    path = "documents/" + id,
    room = path + "/room";
  const inviteLink = { action: "share", revision: 1, start: 0, excerpt };
  await v(room, inviteLink, 403);
  await b(room, inviteLink, 404);
  await a(room, { ...inviteLink, start: 1 }, 409);
  const { url } = await a(room, inviteLink),
    token = url.split("/").at(-1);
  const publicView = await g("discussion", { token });
  assert.deepEqual(Object.keys(publicView).sort(), [
    "excerpt",
    "expires",
    "messages",
  ]);
  assert.equal(publicView.excerpt, excerpt);
  await g("discussion", { token, action: "accept" }, 400);
  const edit = {
    token,
    turn: 0,
    comment: "Please extend",
    proposal: "Support for 18 months.",
  };
  await g("discussion", edit);
  await g("discussion", edit, 409);
  const active = (await a(room)).rooms[0];
  await a(room, {
    action: "reply",
    room: active.id,
    turn: 1,
    comment: "Agreed.",
  });
  assert.equal((await g("discussion", { token })).messages.length, 2);
  assert.equal((await a(path)).revision, 1);
  await a(
    room,
    { action: "accept", turn: 1, room: active.id, revision: 1 },
    409,
  );
  const result = await a(room, {
    action: "accept",
    turn: 2,
    room: active.id,
    revision: 1,
  });
  assert.equal(result.revision, 2);
  assert.equal(
    (await a(path)).draft.body,
    "Support for 18 months.\nPrivate staff note",
  );
  await g("discussion", { token }, 410);
  const replacement = { ...inviteLink, revision: 2, excerpt: edit.proposal };
  const newLink = await a(room, replacement);
  await a(room, { action: "close", room: newLink.id });
  await g("discussion", { token: newLink.url.split("/").at(-1) }, 410);
  const stale = await a(room, replacement);
  await a(path + "/save", { draft, revision: 2 });
  await g("discussion", { token: stale.url.split("/").at(-1) }, 410);
});

test("restoring an editor does not restore guest access they previously created", async () => {
  const a = await register(),
    { client: e, user } = await invite(a, "editor"),
    g = browser();
  const { id } = await a("documents", {
    draft: { title: "Warranty", body: "Scope" },
  });
  const { url } = await e("documents/" + id + "/room", {
    action: "share",
    revision: 1,
    start: 0,
    excerpt: "Scope",
  });
  const link = { token: url.split("/").at(-1) };
  await g("discussion", link);
  await a("settings/member", { member: user.id, access: "suspended" });
  await g("discussion", link, 410);
  await a("settings/member", { member: user.id, access: "editor" });
  await g("discussion", link, 410);
});
