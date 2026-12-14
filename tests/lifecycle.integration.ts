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
