import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, register, reviewed } from "./http.js";
import { consent } from "../shared/model.js";

const base = {
  title: "Studio agreement",
  body: "Services",
  parties: [
    {
      name: "Rae",
      email: "rae@example.org",
      role: "signer",
      order: 1,
      otp: false,
    },
  ],
};

test("an operator can disallow handoff and require separate access codes for every participant", async (t) => {
  const previous = process.env.SIGNING_POLICIES;
  process.env.SIGNING_POLICIES = "access";
  t.after(() => {
    if (previous === undefined) delete process.env.SIGNING_POLICIES;
    else process.env.SIGNING_POLICIES = previous;
  });
  const owner = await register(),
    visitor = browser();
  const path = "documents/" + (await owner("documents", { draft: base })).id;
  const digest = await reviewed(owner, path);
  await owner(path + "/route", { revision: 1, reviewed: digest }, 403);
  const draft = { ...base, assurance: "access" };
  await owner(path + "/save", { revision: 1, draft });
  await owner(path + "/route", { revision: 2, reviewed: digest }, 400);
  await owner(path + "/route", {
    revision: 2,
    reviewed: digest,
    codes: ["a secret"],
  });
  const { links } = await owner(path);
  assert.equal(links.length, 1);
  const token = links[0].url.split("/").at(-1);
  await visitor("recipient/open", { token }, 403);
  await visitor("recipient/act", {
    token,
    code: "a secret",
    mark: "Rae",
    consent,
    answers: {},
    digest,
  });
  const proof = JSON.parse((await owner(path + "/file/proof")).payload);
  assert.ok(
    proof.events.some(
      (e: { event: string; detail: string }) =>
        e.event === "Signing policy" && e.detail === "access",
    ),
  );
  assert.equal(JSON.stringify(proof).includes("a secret"), false);
});
test("private delivery cannot fall back to sender handoff on an offline installation", async () => {
  const owner = await register();
  for (const assurance of ["email", "member"]) {
    const path =
      "documents/" +
      (await owner("documents", { draft: { ...base, assurance } })).id;
    await owner(
      path + "/route",
      { revision: 1, reviewed: await reviewed(owner, path) },
      400,
    );
    assert.equal((await owner(path)).status, "Draft");
  }
});
test("scheduling requires a future time, private delivery and available mail", async () => {
  const owner = await register();
  const draft = {
    ...base,
    deliverAt: new Date(Date.now() + 60000).toISOString(),
  };
  const path = "documents/" + (await owner("documents", { draft })).id;
  await owner(
    path + "/route",
    { revision: 1, reviewed: await reviewed(owner, path) },
    400,
  );
  assert.equal((await owner(path)).status, "Draft");
});
