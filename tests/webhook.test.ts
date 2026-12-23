import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID, createHmac } from "node:crypto";
import { verifyWebhook } from "../scripts/webhook.js";
test("authenticate raw webhook bytes and reject tampering and stale or future attempts", () => {
  const secret = randomUUID(),
    id = randomUUID(),
    now = 1800000000,
    time = String(now),
    doc = randomUUID();
  const body = Buffer.from(
    JSON.stringify({
      id: doc,
      event: "completed",
      time: new Date(now * 1000).toISOString(),
    }),
  );
  const signature = createHmac("sha256", secret)
    .update(id + "." + time + ".")
    .update(body)
    .digest("hex");
  const headers = {
    "ownvero-sign-time": time,
    "ownvero-sign-signature": signature,
    "ownvero-sign-id": id,
  };
  const check = (update = {}, clock = now, raw = body) =>
    verifyWebhook(secret, { ...headers, ...update }, raw, clock);
  assert.equal(check().delivery, id);
  assert.equal(check().event.id, doc);
  assert.throws(() => check({ "ownvero-sign-id": randomUUID() }));
  assert.throws(() => check({ "ownvero-sign-signature": signature.slice(1) }));
  assert.throws(() => check({}, now, Buffer.from(body.toString() + " ")));
  assert.throws(() => check({}, now + 301));
  assert.throws(() => check({}, now - 301));
});
