import express, { type Express } from "express";
import Stripe from "stripe";
import { z } from "zod";
import { totals } from "../shared/model.js";
import { member } from "./auth.js";
import {
  check,
  encrypt,
  decrypt,
  getDoc,
  log,
  one,
  origin,
  tx,
  Problem,
} from "./db.js";
import { verifyFiles } from "./evidence.js";
import { limit } from "./throttle.js";

function settings() {
  const key = process.env.STRIPE_SECRET_KEY,
    secret = process.env.STRIPE_WEBHOOK_SECRET,
    org = process.env.STRIPE_WORKSPACE_ID;
  if (
    !key ||
    !secret ||
    !org ||
    !z.uuid().safeParse(org).success ||
    !/^sk_(test|live)_/.test(key) ||
    !secret.startsWith("whsec_")
  )
    return;
  const live = key.startsWith("sk_live_");
  if (live && !origin.startsWith("https://")) return;
  return { key, secret, org, live };
}

const checkoutSchema = z.object({
  object: z.literal("checkout.session"),
  mode: z.literal("payment"),
  id: z.string().startsWith("cs_"),
  payment_intent: z.string().startsWith("pi_").nullable(),
  amount_total: z.int().positive(),
  currency: z.string(),
  payment_status: z.string(),
});
const chargeSchema = z.object({
  object: z.literal("charge"),
  payment_intent: z.string().startsWith("pi_"),
  amount: z.int().positive(),
  currency: z.string(),
  amount_refunded: z.int().positive(),
});
const relevant = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "charge.refunded",
]);

export function stripeEvents(app: Express) {
  // Stripe authenticates the original byte sequence, before the browser JSON parser.
  app.post(
    "/api/stripe/events",
    limit("stripe", 300),
    express.raw({ type: "application/json", limit: "256kb", inflate: false }),
    async (req, res) => {
      const cfg = settings();
      check(cfg, "Payments disabled", 404);
      let event: Stripe.Event;
      try {
        event = Stripe.webhooks.constructEvent(
          req.body,
          req.get("stripe-signature") || "",
          cfg.secret,
          300,
        );
      } catch {
        throw new Problem(400, "Invalid Stripe event");
      }
      check(
        event.livemode === cfg.live &&
          !event.account &&
          typeof event.id === "string",
        "Unexpected Stripe account or mode",
        400,
      );
      if (!relevant.has(event.type)) {
        res.sendStatus(204);
        return;
      }
      const refund =
        event.type === "charge.refunded"
          ? chargeSchema.parse(event.data.object)
          : null;
      const session = refund ? null : checkoutSchema.parse(event.data.object);
      await tx(async (db) => {
        const p = await one(
          db,
          `select c.* from docs d join checkouts c on c.doc=d.id where d.org=$1 and c.live=$2 and (c.session=$3 or c.intent=$4) for update of d,c`,
          [cfg.org, cfg.live, session?.id, refund?.payment_intent],
        );
        // Retry if the provider raced the local session commit or delivered a refund first.
        check(p, "Unmatched payment. Reconcile the provider event.", 409);
        const obj = session ?? refund;
        check(
          obj &&
            obj.currency === p.currency &&
            Number(p.amount) === (session?.amount_total ?? refund?.amount) &&
            (!p.intent ||
              !obj.payment_intent ||
              obj.payment_intent === p.intent),
          "Payment amount, currency or intent mismatch",
          409,
        );
        const saved = await db.query(
          "insert into payment_events(id,doc,kind) values($1,$2,$3) on conflict do nothing",
          [event.id, p.doc, event.type],
        );
        if (!saved.rowCount) return;
        let state = p.state,
          refunded = Number(p.refunded);
        if (refund) {
          check(
            refund.amount_refunded <= refund.amount &&
              ["Paid", "Partially refunded", "Refunded"].includes(state),
            "Await matching paid checkout",
            409,
          );
          refunded = Math.max(refunded, refund.amount_refunded);
          state =
            refunded === refund.amount ? "Refunded" : "Partially refunded";
        } else if (
          session &&
          !["Paid", "Partially refunded", "Refunded"].includes(state)
        ) {
          if (event.type === "checkout.session.expired") state = "Expired";
          else if (event.type === "checkout.session.async_payment_failed")
            state = "Failed";
          else if (session.payment_status === "paid" && session.payment_intent)
            state = "Paid";
        }
        await db.query(
          "update checkouts set state=$2,refunded=$3,intent=coalesce(intent,$4),link=case when $2='Pending' then link end where doc=$1",
          [p.doc, state, refunded, obj.payment_intent],
        );
        if (state !== p.state || refunded !== Number(p.refunded))
          await log(db, p.doc, "Stripe", "Payment · " + state, event.id);
      });
      res.json({ received: true });
    },
  );
}

export function payments(app: Express) {
  const path = "/api/documents/:id/checkout";
  app.get(
    path,
    member("owner", async (db, user, req) => {
      const d = await getDoc(db, user, z.uuid().parse(req.params.id));
      const cfg = settings();
      if (
        !cfg ||
        cfg.org !== d.org ||
        !d.proof ||
        d.status !== "Completed" ||
        d.erase_at
      )
        return { enabled: false };
      verifyFiles(d);
      const total = totals(d.draft).once;
      if (total < 1n || total > 99999999n || d.draft.terms.currency === "KWD")
        return { enabled: false };
      const p = await one(
        db,
        "select *,expires>now() as active from checkouts where doc=$1",
        [d.id],
      );
      return {
        enabled: true,
        live: p ? Boolean(p.live) : cfg.live,
        state: p?.state ?? "Unpaid",
        currency: d.draft.terms.currency,
        total: String(total),
        refunded: p?.refunded ?? "0",
        link:
          p?.active && p.link && Boolean(p.live) === cfg.live
            ? decrypt(p.link)
            : undefined,
      };
    }),
  );
  app.post(
    path,
    member("owner", async (db, user, req) => {
      const cfg = settings();
      check(cfg && cfg.org === user.org, "Payments disabled", 404);
      const d = await getDoc(db, user, z.uuid().parse(req.params.id));
      check(
        d.status === "Completed" && d.proof && !d.erase_at,
        "A completed agreement is required",
        409,
      );
      verifyFiles(d);
      const total = totals(d.draft).once,
        currency = d.draft.terms.currency;
      check(
        req.body.digest === d.digest &&
          req.body.total === String(total) &&
          total > 0n &&
          total <= 99999999n &&
          currency !== "KWD",
        "Review the one-time payment amount again",
        409,
      );
      if (await one(db, "select 1 from checkouts where doc=$1", [d.id]))
        return { created: false };
      const stripe = new Stripe(cfg.key, {
        maxNetworkRetries: 0,
        timeout: 8000,
      });
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [
            {
              price_data: {
                currency: currency.toLowerCase(),
                unit_amount: Number(total),
                product_data: { name: "Agreement payment" },
              },
              quantity: 1,
            },
          ],
          success_url: origin + "/payment-return",
          cancel_url: origin + "/payment-return",
        },
        { idempotencyKey: "ownvero-sign-" + d.id + "-" + d.digest },
      );
      check(
        session.livemode === cfg.live &&
          session.url &&
          new URL(session.url).origin === "https://checkout.stripe.com" &&
          session.currency === currency.toLowerCase() &&
          session.amount_total === Number(total),
        "Stripe response did not match. Reconcile before retrying.",
        502,
      );
      await db.query(
        "insert into checkouts(doc,session,amount,currency,link,live,expires) values($1,$2,$3,$4,$5,$6,to_timestamp($7))",
        [
          d.id,
          session.id,
          String(total),
          session.currency,
          encrypt(session.url),
          cfg.live,
          session.expires_at,
        ],
      );
      await log(
        db,
        d.id,
        user.email,
        "Created Stripe Checkout",
        currency + " " + total + " minor units",
      );
      return { created: true };
    }),
  );
  app.get("/payment-return", (_req, res) =>
    res
      .set("Cache-Control", "no-store")
      .type("text/plain")
      .send(
        "You can close this page. Check your payment status with the sender. This page is not a payment receipt.",
      ),
  );
}
