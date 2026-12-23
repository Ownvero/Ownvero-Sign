import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { browser, register, reviewed, url } from "./http.js";
import { pool, random, sha } from "../server/db.js";
import { draftSchema, consent } from "../shared/model.js";
test("isolate organisations and reject stale autosaves or anonymous reads", async () => {
  const a = await register(),
    b = await register(),
    draft = draftSchema.parse({ title: "Confidential" });
  const { id } = await a("documents", { draft });
  await b("documents/" + id, undefined, 404);
  await browser()("documents/" + id, undefined, 401);
  await a("documents/" + id + "/save", {
    revision: 1,
    draft: { ...draft, title: "Approved version" },
  });
  await a("documents/" + id + "/save", { revision: 1, draft }, 409);
  assert.equal((await a("documents/" + id)).versions.length, 2);
  assert.equal((await b("workspace")).documents.length, 0);
});
const party = (name: string, role = "signer") => ({
  name,
  email: name + "@example.org",
  order: 1,
  role,
  otp: false,
});
const fromLink = (s: string) => s.split("/").at(-1) ?? "";
test("freeze, approve, send, sign concurrently, reject replay and renew without changing PDF", async () => {
  const sender = await register(),
    visitor = browser();
  const draft = draftSchema.parse({
    title: "Work agreement",
    body: "Services français\n---\nΥπηρεσίες",
    parties: [party("rae", "approver"), party("lee"), party("jay")],
  });
  const { id } = await sender("documents", { draft }),
    path = "documents/" + id;
  await sender(path + "/route", { revision: 1, reviewed: "0".repeat(64) }, 409);
  assert.equal((await sender(path)).status, "Draft");
  await sender(path + "/route", {
    revision: 1,
    reviewed: await reviewed(sender, path),
  });
  const doc = await sender(path);
  assert.equal(doc.status, "In review");
  assert.equal(doc.links.length, 1);
  const token = fromLink(doc.links[0].url);
  const review = await visitor("recipient/open", { token });
  assert.equal(review.digest, doc.digest);
  await sender(path + "/save", { revision: 1, draft }, 409);
  await sender(path + "/send", {}, 409);
  const accept = {
    consent,
    digest: doc.digest,
    mark: "Rae",
    answers: {},
    token,
  };
  await visitor("recipient/act", { ...accept, consent: "" }, 400);
  await visitor("recipient/act", accept);
  await visitor("recipient/act", accept, 410);
  await sender(path + "/send", {}, 400);
  await sender(path + "/send", { reviewed: "0".repeat(64) }, 409);
  await sender(path + "/send", {
    reviewed: sha(await sender(path + "/file/source")),
  });
  const sent = await sender(path);
  assert.equal(sent.links.length, 2);
  const actions = sent.links.map((l: { url: string; index: number }) => ({
    ...accept,
    token: fromLink(l.url),
    mark: draft.parties[l.index].name,
  }));
  await visitor(
    "recipient/act",
    { ...actions[0], digest: "0".repeat(64) },
    409,
  );
  const receipts = await Promise.all(
    actions.map((a: unknown) => browser()("recipient/act", a)),
  );
  const tickets = receipts.filter((v) => v.download);
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].status, "Completed");
  const ticket = tickets[0].download;
  await visitor("recipient/act", actions[0], 410);
  const final = await sender(path);
  assert.equal(final.status, "Completed");
  assert.equal(
    final.events.filter((e: { event: string }) => e.event === "Completed")
      .length,
    1,
  );
  const pdf = await sender(path + "/file/final");
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  const received = await visitor("recipient/copy", { ticket });
  assert.deepEqual(received, pdf);
  await visitor("recipient/copy", { ticket }, 410);
  const expired = random();
  await pool.query(
    "insert into copy_grants(doc,hashed,expires) values($1,$2,now()-interval '1 minute')",
    [id, sha(expired)],
  );
  await visitor("recipient/copy", { ticket: expired }, 410);
  await sender(path + "/terms", { ...draft.terms, end: "2030-01-01" });
  assert.deepEqual(pdf, await sender(path + "/file/final"));
  assert.equal(
    (await sender(path + "/file/proof")).payload.includes(final.fingerprint),
    true,
  );
});
test("workspace invitations, restricted viewers, access codes, rotation, decline and tampered file", async () => {
  const owner = await register(),
    guest = browser(),
    viewer = browser();
  const email = randomUUID() + "@example.org";
  const { key } = await owner("settings/invite", { email, role: "viewer" });
  await viewer("setup", {
    email,
    password: randomUUID(),
    key,
    name: "Read only",
  });
  const draft = draftSchema.parse({
    title: "Protected",
    body: "One",
    parties: [party("lee")],
  });
  const { id } = await owner("documents", { draft });
  const path = "documents/" + id;
  await viewer(path + "/route", { revision: 1 }, 403);
  await owner(path + "/route", {
    revision: 1,
    reviewed: await reviewed(owner, path),
    codes: ["219583"],
  });
  assert.equal((await viewer(path)).links.length, 0);
  const token = fromLink((await owner(path)).links[0].url);
  await guest("recipient/open", { token, code: "notcorrect" }, 403);
  await owner(path + "/resend", {});
  await guest("recipient/open", { token, code: "219583" }, 410);
  const next = fromLink((await owner(path)).links[0].url);
  await guest("recipient/decline", {
    token: next,
    code: "219583",
    reason: "Please update date",
  });
  assert.equal((await owner(path)).status, "Declined");
  await guest("recipient/open", { token: next, code: "219583" }, 410);
  await pool.query("update docs set source='tampered' where id=$1", [id]);
  await owner(path + "/file/source", undefined, 409);
});
test("bulk signing creates distinct envelopes exactly once and supports a revocable reusable form", async () => {
  const a = await register(),
    draft = draftSchema.parse({
      title: "Project",
      body: "Welcome {{client}}",
      parties: [party("lee")],
    });
  const { id } = await a("documents", { draft });
  const input = {
    key: randomUUID(),
    revision: 1,
    recipients: [party("jamie"), party("taylor")].map(({ name, email }) => ({
      name,
      email,
    })),
  };
  const path = "documents/" + id;
  const batch = {
    ...input,
    reviewed: await Promise.all(
      input.recipients.map(async (person) =>
        sha(await a(path + "/distribution-preview", { revision: 1, person })),
      ),
    ),
  };
  const { ids } = await a(path + "/batch", batch);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual((await a(path + "/batch", batch)).ids, ids);
  await a(
    path + "/batch",
    { ...batch, recipients: batch.recipients.slice(0, 1) },
    409,
  );
  await a(
    path + "/batch",
    {
      ...batch,
      recipients: [
        ...batch.recipients,
        { name: "Other", email: "other@example.org" },
      ],
    },
    409,
  );
  assert.equal((await a("workspace")).documents.length, 3);
  const { token } = await a(path + "/form", {
    revision: 1,
    reviewed: sha(await a(path + "/distribution-preview", { revision: 1 })),
  });
  const details = {
    token,
    email: "alex@example.org",
    name: "Alex",
    key: randomUUID(),
  };
  const r = await browser()("public/start", {
    ...details,
    reviewed: sha(await browser()("public/preview", details)),
  });
  assert.equal(
    (await browser()("recipient/open", { token: fromLink(r.url) })).name,
    "Alex",
  );
  await a(path + "/unpublish", {});
  await browser()(
    "public/start",
    { token, email: "sam@example.org", name: "Sam", key: randomUUID() },
    410,
  );
});
test("an altered previous signature prevents completion", async () => {
  const send = await register(),
    signer = browser();
  const draft = draftSchema.parse({
    title: "Inspection",
    body: "Confirm",
    parties: [party("sam"), party("ben")],
  });
  const { id } = await send("documents", { draft }),
    path = "documents/" + id;
  await send(path + "/route", {
    revision: 1,
    reviewed: await reviewed(send, path),
  });
  const { links, digest } = await send(path);
  const input = { digest, consent, answers: {}, mark: "Sam" };
  await signer("recipient/act", { ...input, token: fromLink(links[0].url) });
  await pool.query(
    "update decisions set mark='Edited' where doc=$1 and idx=0",
    [id],
  );
  await signer(
    "recipient/act",
    { ...input, token: fromLink(links[1].url), mark: "Ben" },
    409,
  );
  assert.equal((await send(path)).status, "In progress");
});
test("legal hold prevails over a scheduled erasure and only the owner can schedule", async () => {
  const a = await register();
  const { id } = await a("documents", { draft: { title: "Obsolete draft" } });
  const path = "documents/" + id;
  await a(path + "/hold", {});
  await a(path + "/erase", { confirm: id }, 409);
  await a(path + "/hold", {});
  await a(path + "/erase", { confirm: id });
  assert.ok((await a(path)).eraseAt);
  await a(path + "/hold", {});
  assert.equal((await a(path)).eraseAt, null);
  await a(path + "/hold", {});
  await a(path + "/erase", { confirm: id });
  const { tick } = await import("../server/jobs.js");
  await tick();
  await a(path);
  await pool.query(
    "update docs set erase_at=now()-interval '1 day' where id=$1",
    [id],
  );
  await tick();
  await a(path, undefined, 404);
});
test("read-only keys cannot send, service key writes are idempotent, expired links cannot be used", async () => {
  const send = await register();
  const draft = draftSchema.parse({
    title: "Work order",
    body: "Complete the order",
    parties: [party("owner")],
  });
  const read = await send("settings/key", { scope: "read" }),
    write = await send("settings/key", { scope: "draft" });
  const key = randomUUID();
  const api = (path: string, token: string, data?: unknown) =>
    fetch(url + "/api/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + token,
        "idempotency-key": key,
        "content-type": "application/json",
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  assert.equal((await api("documents", read.key, { draft })).status, 403);
  const first = await (await api("documents", write.key, { draft })).json();
  assert.equal(
    (await (await api("documents", write.key, { draft })).json()).id,
    first.id,
  );
  assert.equal(
    (await api("documents", write.key, { draft: { ...draft, title: "Other" } }))
      .status,
    409,
  );
  const path = "documents/" + first.id;
  assert.equal(
    (await api(path + "/route", write.key, { revision: 1 })).status,
    403,
  );
  await send(path + "/route", {
    revision: 1,
    reviewed: await reviewed(send, path),
  });
  assert.deepEqual((await (await api(path, read.key)).json()).links, []);
  const token = fromLink((await send(path)).links[0].url);
  await pool.query(
    "update docs set expires=now()-interval '1 minute' where id=$1",
    [first.id],
  );
  await browser()("recipient/open", { token }, 410);
  const { tick } = await import("../server/jobs.js");
  await tick();
  assert.equal((await send(path)).status, "Expired");
  await send("settings/revoke-keys", {});
  assert.equal((await api("workspace", read.key)).status, 401);
});
test("a delegate gets a fresh request only with all required approvals and original consent", async () => {
  const sender = await register(),
    first = browser();
  const draft = draftSchema.parse({
    title: "Delegation",
    body: "Review exact duties",
    parties: [party("alex")],
  });
  const { id } = await sender("documents", { draft }),
    path = "documents/" + id;
  await sender(path + "/route", {
    revision: 1,
    reviewed: await reviewed(sender, path),
  });
  const r = await sender(path);
  const input = {
    name: "Ellis",
    email: "ellis@example.org",
    token: fromLink(r.links[0].url),
    digest: r.digest,
  };
  await first("recipient/delegate", input, 400);
  await first("recipient/delegate", { ...input, consent: true });
  await first("recipient/open", { token: input.token }, 410);
  const proposal = await sender(path);
  assert.equal(proposal.status, "Voided");
  const { id: next } = await sender(path + "/accept-delegate", {
    request: proposal.delegation.id,
  });
  const replacement = await sender("documents/" + next);
  assert.equal(replacement.status, "Draft");
  assert.equal(replacement.draft.parties[0].email, input.email);
  assert.equal(replacement.parent, id);
  await sender(
    path + "/accept-delegate",
    { request: proposal.delegation.id },
    409,
  );
});
test("offline verifier checks the expected key, certificate, source and completed bytes", async () => {
  const sender = await register();
  const { id } = await sender("documents", {
    draft: { title: "Evidence", body: "Reviewed", parties: [party("kai")] },
  });
  const path = "documents/" + id;
  await sender(path + "/route", {
    revision: 1,
    reviewed: await reviewed(sender, path),
  });
  const doc = await sender(path);
  await browser()("recipient/act", {
    digest: doc.digest,
    consent,
    token: fromLink(doc.links[0].url),
    mark: "Kai",
    answers: {},
  });
  const { verifyPackage } = await import("../scripts/verify.js");
  const proof = await sender(path + "/file/proof"),
    publicKey = (await sender("public-key")).publicKey;
  const files = {
    source: await sender(path + "/file/source"),
    final: await sender(path + "/file/final"),
    certificate: await sender(path + "/file/certificate"),
  };
  assert.equal(verifyPackage(proof, publicKey, files).id, id);
  const { verifyExport } = await import("../client/check.js");
  const bytes = {
    source: Uint8Array.from(files.source).buffer,
    final: Uint8Array.from(files.final).buffer,
    certificate: Uint8Array.from(files.certificate).buffer,
  };
  const verified = await verifyExport(id, proof, publicKey, bytes);
  assert.equal(verified.final, JSON.parse(proof.payload).final);
  await assert.rejects(
    verifyExport(id, proof, publicKey, { ...bytes, final: bytes.source }),
  );
  await assert.rejects(verifyExport(randomUUID(), proof, publicKey, bytes));
  await assert.rejects(
    verifyExport(
      id,
      { ...proof, payload: proof.payload + " " },
      publicKey,
      bytes,
    ),
  );
  await assert.rejects(verifyExport(id, proof, "untrusted", bytes));
  assert.throws(() =>
    verifyPackage(proof, publicKey, {
      ...files,
      final: Buffer.concat([files.final, Buffer.from("!")]),
    }),
  );
  assert.throws(() => verifyPackage(proof, "unknown", files));
});
test("field values must belong to the active recipient, attachments are recoverable and tenant isolated", async () => {
  const sender = await register(),
    other = await register(),
    signer = browser();
  const field = {
    type: "checkbox",
    page: 1,
    x: 0.12,
    y: 0.5,
    w: 0.2,
    h: 0.06,
    party: 0,
    label: "Confirmed",
    options: "",
    required: true,
    when: -1,
  };
  const draft = {
    title: "Service schedule",
    body: "Supplier must deliver by 2030-01-23.",
    parties: [party("kia")],
    fields: [
      field,
      { ...field, y: 0.6, label: "Reference", type: "attachment", when: 0 },
    ],
  };
  const { id } = await sender("documents", { draft }),
    path = "documents/" + id;
  await sender(path + "/route", {
    revision: 1,
    reviewed: await reviewed(sender, path),
  });
  const record = await sender(path);
  const token = fromLink(record.links[0].url);
  const accept = { token, mark: "Kia", consent, digest: record.digest };
  await signer("recipient/act", { ...accept, answers: { 0: "true" } }, 400);
  const { default: sharp } = await import("sharp");
  const file = await sharp({
    create: { width: 128, height: 40, channels: 3, background: "#143020" },
  })
    .png()
    .toBuffer();
  const answers = {
    0: "true",
    1: "data:image/png;base64," + file.toString("base64"),
  };
  await signer(
    "recipient/act",
    { ...accept, answers: { ...answers, 2: "unassigned" } },
    400,
  );
  await signer("recipient/act", { ...accept, answers });
  assert.equal((await sender(path)).attachments[0].label, "Reference");
  assert.deepEqual(await sender(path + "/attachment/1"), file);
  await other(path + "/attachment/1", undefined, 404);
  const review = await sender("intelligence/" + id, { mode: "review" });
  assert.equal(review.candidates[0].due, "2030-01-23");
  await other("intelligence/" + id, { mode: "review" }, 404);
});
test("signed webhook retries reach a durable inbox once, even when acknowledgement is lost", async (t) => {
  const { receiveWebhook } = await import("../scripts/webhook.js");
  const { tick } = await import("../server/jobs.js");
  const sender = await register();
  const { id } = await sender("documents", {
    draft: { title: "Consulting", body: "Review", parties: [party("lea")] },
  });
  const secret = randomUUID(),
    target = "https://sink.example.org/delivery";
  const client = await pool.connect();
  t.after(() => client.release());
  await client.query(
    "create temporary table ownvero_sign_inbox(delivery uuid primary key,event jsonb not null)",
  );
  const original = global.fetch,
    priorUrl = process.env.WEBHOOK_URL,
    priorSecret = process.env.WEBHOOK_SECRET;
  t.after(() => {
    global.fetch = original;
    if (priorUrl) process.env.WEBHOOK_URL = priorUrl;
    else delete process.env.WEBHOOK_URL;
    if (priorSecret) process.env.WEBHOOK_SECRET = priorSecret;
    else delete process.env.WEBHOOK_SECRET;
  });
  process.env.WEBHOOK_URL = target;
  process.env.WEBHOOK_SECRET = secret;
  const receipts: boolean[] = [];
  global.fetch = async (url, options) => {
    if (String(url) !== target) {
      assert.ok(String(url).startsWith("http://127.0.0.1:"));
      return original(url, options);
    }
    const result = await receiveWebhook(
      client,
      secret,
      Object.fromEntries(new Headers(options?.headers)),
      Buffer.from(String(options?.body)),
    );
    receipts.push(result.received);
    return new Response(null, { status: result.received ? 503 : 204 });
  };
  await sender("documents/" + id + "/route", {
    revision: 1,
    reviewed: await reviewed(sender, "documents/" + id),
  });
  await tick();
  await pool.query("update jobs set available=now() where doc=$1", [id]);
  await tick();
  assert.deepEqual(receipts, [true, false]);
  const inbox = await client.query("select event from ownvero_sign_inbox");
  assert.equal(inbox.rowCount, 1);
  assert.equal(inbox.rows[0].event.id, id);
  assert.equal(inbox.rows[0].event.event, "sent");
  assert.equal(
    (await sender("documents/" + id)).deliveries[0].state,
    "Delivered",
  );
});
