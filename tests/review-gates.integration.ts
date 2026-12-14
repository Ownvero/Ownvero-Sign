import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { browser, register, reviewed } from "./http.js";
import { sha } from "../server/db.js";

const draft = {
  title: "Review before issue",
  body: "I agree with {{client}}",
  variables: { client: "Rae" },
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
const revision = 1;
const people = [
  { name: "Rae", email: "rae@example.org" },
  { name: "Lee", email: "lee@example.org" },
];

test("missing sender review cannot issue a signing credential", async () => {
  const owner = await register(),
    path = "documents/" + (await owner("documents", { draft })).id;
  await owner(path + "/route", { revision }, 400);
  assert.equal((await owner(path)).status, "Draft");
  await owner(path + "/route", {
    revision,
    reviewed: await reviewed(owner, path),
  });
});

test("all recipient previews must match, including retries, or the entire batch rolls back", async () => {
  const owner = await register(),
    path = "documents/" + (await owner("documents", { draft })).id;
  const batch = { revision, key: randomUUID(), recipients: people };
  await owner(path + "/batch", batch, 400);
  const digests = await Promise.all(
    people.map(async (person) =>
      sha(await owner(path + "/distribution-preview", { revision, person })),
    ),
  );
  assert.notEqual(digests[0], digests[1]);
  await owner(
    path + "/batch",
    { ...batch, reviewed: [digests[0], digests[0]] },
    409,
  );
  assert.equal((await owner("workspace")).documents.length, 1);
  const { ids } = await owner(path + "/batch", { ...batch, reviewed: digests });
  await owner(
    path + "/batch",
    { ...batch, reviewed: [digests[1], digests[0]] },
    409,
  );
  assert.deepEqual(
    await Promise.all(
      ids.map(async (id: string) => (await owner("documents/" + id)).digest),
    ),
    digests,
  );
});

test("publication and personalised form requests require distinct reviewed copies, closing a form revokes outstanding previews", async () => {
  const owner = await register(),
    visitor = browser(),
    path = "documents/" + (await owner("documents", { draft })).id;
  await owner(path + "/form", { revision }, 400);
  const sample = sha(await owner(path + "/distribution-preview", { revision }));
  await owner(
    path + "/form",
    { revision, reviewed: await reviewed(owner, path) },
    409,
  );
  const { token } = await owner(path + "/form", { revision, reviewed: sample });
  const request = { token, ...people[1], key: randomUUID() };
  await visitor("public/start", request, 400);
  await visitor("public/start", { ...request, reviewed: sample }, 409);
  const digest = sha(await visitor("public/preview", request));
  const { url } = await visitor("public/start", {
    ...request,
    reviewed: digest,
  });
  assert.equal(
    (await visitor("recipient/open", { token: url.split("/").at(-1) })).digest,
    digest,
  );
  await visitor("public/start", { ...request, reviewed: sample }, 409);
  await owner(path + "/unpublish", {});
  await visitor("public/start", { ...request, reviewed: digest }, 410);
  await visitor("public/preview", request, 410);
});
