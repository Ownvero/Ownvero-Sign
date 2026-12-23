import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { consent, draftSchema } from "../shared/model.js";
import { pool, sha } from "../server/db.js";
import { register, url, browser } from "./http.js";

test("v1 service status isolates tenants and requires intact completed evidence", async () => {
  const a = await register(),
    b = await register();
  const { key } = await a("settings/key", { scope: "status" });
  const { key: foreign } = await b("settings/key", { scope: "status" });
  const { key: editor } = await a("settings/key", { scope: "draft" });
  const draft = draftSchema.parse({
    title: "Private terms",
    body: "Delivery",
    parties: [
      {
        name: "Ari",
        email: "ari@example.org",
        role: "signer",
        order: 1,
        otp: false,
      },
    ],
  });
  const { id } = await a("documents", { draft });
  const path = `documents/${id}`;
  const endpoint = `/api/v1/${path}/status`;
  const get = (path: string, token = key) =>
    fetch(url + path, { headers: { authorization: `Bearer ${token}` } });
  const status = await get(endpoint);
  assert.equal(status.status, 200);
  const body = await status.json();
  assert.deepEqual(Object.keys(body).sort(), [
    "evidence",
    "finalSha256",
    "id",
    "revision",
    "status",
  ]);
  assert.equal(body.evidence, "none");
  assert.equal((await get(endpoint, foreign)).status, 404);
  for (const route of [
    "/api/workspace",
    `/api/${path}`,
    `/api/${path}/file/final`,
  ])
    assert.equal((await get(route)).status, 403);
  const post = (token: string) =>
    fetch(`${url}/api/v1/documents`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ draft }),
    });
  assert.equal((await post(key)).status, 403);
  assert.equal((await post(editor)).status, 400);
  await a(`${path}/route`, {
    revision: 1,
    reviewed: sha(await a("preview", draft)),
  });
  const routed = await a(path);
  await browser()("recipient/act", {
    mark: "Ari",
    consent,
    answers: {},
    digest: routed.digest,
    token: routed.links[0].url.split("/").at(-1),
  });
  const final = await (await get(endpoint)).json();
  assert.equal(final.evidence, "v2-verified");
  assert.equal(final.finalSha256, sha(await a(`${path}/file/final`)));
  await pool.query("update docs set final=$2 where id=$1", [
    id,
    Buffer.from(randomUUID()),
  ]);
  assert.equal((await get(endpoint)).status, 409);
});

import { spawn } from "node:child_process";
import { once } from "node:events";
import { OwnveroSignError, ownveroSign } from "../scripts/sdk.js";
import { statusServer } from "../scripts/mcp.js";

test("SDK retries only by explicit key, and stdio tools can read only allowed statuses", async () => {
  const a = await register();
  const status = await a("settings/key", { scope: "status" });
  const write = await a("settings/key", { scope: "draft" });
  const sdk = ownveroSign(url, write.key);
  const key = randomUUID(),
    input = { draft: { title: "Do not disclose", body: "Private manuscript" } };
  const { id } = await sdk.createDraft(input, key);
  assert.equal((await sdk.createDraft(input, key)).id, id);
  await assert.rejects(
    sdk.createDraft({ draft: { title: "Changed" } }, key),
    (e: unknown) => e instanceof OwnveroSignError && e.status === 409,
  );
  await assert.rejects(
    sdk.status(id, true),
    (e: unknown) => e instanceof OwnveroSignError && e.status === 403,
  );
  assert.throws(() => ownveroSign("http://untrusted.example", status.key));
  assert.throws(() => statusServer(url, status.key, []));
  const rpc = (method: string, params?: unknown, id?: number) =>
    `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
  const invoke = (doc: string) => ({
    name: "agreement_status",
    arguments: { id: doc },
  });
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/mcp.ts"], {
    env: {
      PATH: process.env.PATH,
      OWNVERO_SIGN_ORIGIN: url,
      OWNVERO_SIGN_STATUS_KEY: status.key,
      OWNVERO_SIGN_DOCUMENT_IDS: id,
    },
    stdio: "pipe",
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data;
  });
  const close = once(child, "close");
  child.stdin.end(
    [
      rpc("tools/list", {}, 1),
      rpc("initialize", { protocolVersion: "2025-06-18" }, 2),
      rpc("notifications/initialized"),
      rpc("tools/list", {}, 3),
      rpc("tools/call", invoke(id), 4),
      rpc("tools/call", invoke(randomUUID()), 5),
      rpc("tools/call", { name: "sign", arguments: { id } }, 6),
    ].join(""),
  );
  assert.equal((await close)[0], 0);
  assert.doesNotMatch(
    output,
    /Private manuscript|Do not disclose|finalSha256|@example/,
  );
  assert.ok(!output.includes(status.key));
  const responses = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(responses.length, 6);
  assert.equal(responses[0].error.code, -32600);
  assert.equal(responses[1].result.protocolVersion, "2025-06-18");
  assert.deepEqual(
    responses[2].result.tools.map((t: { name: string }) => t.name),
    ["agreement_status"],
  );
  assert.equal(JSON.parse(responses[3].result.content[0].text).status, "Draft");
  assert.equal(responses[4].result.isError, true);
  assert.equal(responses[5].error.code, -32602);
  await a("settings/revoke-keys", {});
  await assert.rejects(
    sdk.status(id),
    (e: unknown) => e instanceof OwnveroSignError && e.status === 401,
  );
});
