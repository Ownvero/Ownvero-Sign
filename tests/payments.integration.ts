import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { browser, reviewed, register, url } from "./http.js";
import { consent } from "../shared/model.js";
import { pool } from "../server/db.js";

test("a signed agreement is unpaid until a verified matching Checkout event, including duplicate and refund ordering", async () => {
  const call = await register(),
    other = await register();
  const draft = {
    title: "Consulting",
    body: "Agreed",
    parties: [
      {
        role: "signer",
        order: 1,
        name: "Test",
        email: "guest@example.org",
        otp: false,
      },
    ],
    lines: [
      {
        name: "Design work",
        price: "125.50",
        quantity: 2,
        discount: 0,
        tax: 0,
        included: true,
        period: "Once",
      },
    ],
  };
  const { id } = await call("documents", { draft }),
    path = "documents/" + id;
  const digest = await reviewed(call, path);
  await call(path + "/route", { revision: 1, reviewed: digest });
  const { links } = await call(path);
  await browser()("recipient/act", {
    token: links[0].url.split("/").at(-1),
    consent,
    digest,
    mark: "Test",
    answers: {},
  });
  const endpoint = path + "/checkout";
  assert.deepEqual(await call(endpoint), { enabled: false });
  const secret = "whsec_" + randomUUID(),
    org = (await call("workspace")).user.org;
  process.env.STRIPE_SECRET_KEY = "sk_test_" + randomUUID();
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  process.env.STRIPE_WORKSPACE_ID = org;
  assert.equal((await call(endpoint)).state, "Unpaid");
  await other(endpoint, undefined, 404);
  await call(endpoint, { digest, total: "5" }, 409);
  const session = "cs_test_" + randomUUID(),
    intent = "pi_" + randomUUID();
  await pool.query(
    "insert into checkouts(doc,session,amount,currency,live) values ($1,$2,25100,'gbp',false)",
    [id, session],
  );
  const checkout = {
    id: session,
    object: "checkout.session",
    mode: "payment",
    payment_status: "paid",
    amount_total: 25100,
    currency: "gbp",
    payment_intent: intent,
  };
  const notify = async (
    type: string,
    object: object,
    expected = 200,
    event = randomUUID(),
    bad = false,
  ) => {
    const payload = JSON.stringify({
      id: "evt_" + event,
      type,
      object: "event",
      livemode: false,
      data: { object },
    });
    const response = await fetch(url + "/api/stripe/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Stripe-Signature": Stripe.webhooks.generateTestHeaderString({
          payload,
          secret: bad ? randomUUID() : secret,
        }),
      },
      body: payload,
    });
    assert.equal(response.status, expected);
  };
  const done = "checkout.session.completed";
  await notify(done, checkout, 400, randomUUID(), true);
  await notify(done, { ...checkout, amount_total: 25101 }, 409);
  await notify(done, { ...checkout, payment_status: "unpaid" });
  assert.equal((await call(endpoint)).state, "Pending");
  await notify("checkout.session.async_payment_failed", {
    ...checkout,
    payment_status: "unpaid",
  });
  assert.equal((await call(endpoint)).state, "Failed");
  const event = randomUUID();
  await Promise.all([
    notify(done, checkout, 200, event),
    notify(done, checkout, 200, event),
  ]);
  await notify("checkout.session.expired", {
    ...checkout,
    payment_status: "unpaid",
  });
  assert.equal((await call(endpoint)).state, "Paid");
  const charge = {
    id: "ch_test",
    object: "charge",
    payment_intent: intent,
    currency: "gbp",
    amount: 25100,
    amount_refunded: 100,
  };
  await notify("charge.refunded", charge);
  assert.equal((await call(endpoint)).state, "Partially refunded");
  await notify("charge.refunded", { ...charge, amount_refunded: 25100 });
  await notify("charge.refunded", charge);
  await notify(done, checkout);
  assert.equal((await call(endpoint)).state, "Refunded");
  assert.equal(
    (await call(path)).events.filter(
      (e: { event: string }) => e.event === "Payment · Paid",
    ).length,
    1,
  );
});
