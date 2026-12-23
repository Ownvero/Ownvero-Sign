import { strict as assert } from "node:assert";
import test from "node:test";
import { prepareHandoff } from "../scripts/handoff.js";

const quote = {
  source: "Ownvero CRM",
  workspace: "one",
  record: "quote-1",
  revision: "1",
  data: {
    id: "quote-1",
    status: "draft",
    expired: false,
    dealId: "deal-01",
    number: "Q123",
    depositPercent: 0,
    title: "Delivery",
    intro: "Monthly support",
    terms: "Due on receipt",
    currency: "GBP",
    total: 36,
    contactName: "Rae",
    contactEmail: "rae@example.org",
    companyName: "Workbench",
    lines: [
      {
        name: "Support",
        quantity: 2,
        unitPrice: 20,
        discountPercent: 25,
        taxRate: 20,
        billing: "monthly",
        total: 36,
      },
    ],
  },
};
test("deal quote handoff reconciles every line, rejects rounding differences and binds explicit review", () => {
  const plan = prepareHandoff(quote);
  const { draft } = plan.accept(plan.digest);
  assert.equal(draft.lines[0].period, "Monthly");
  assert.equal(draft.parties[0].email, "rae@example.org");
  assert.match(draft.terms.metadata, /deal-01/);
  const changed = prepareHandoff({
    ...quote,
    data: { ...quote.data, title: "Changed" },
  });
  assert.equal(changed.idempotencyKey, plan.idempotencyKey);
  assert.throws(() => changed.accept(plan.digest));
  assert.throws(() =>
    prepareHandoff({ ...quote, data: { ...quote.data, total: 37 } }),
  );
  const lines = [{ ...quote.data.lines[0], billing: "quarterly" }];
  assert.throws(() =>
    prepareHandoff({ ...quote, data: { ...quote.data, lines } }),
  );
});
test("approved contact handoff omits unreviewed or inferred channels", () => {
  const source = {
    source: "Ownvero Leads",
    workspace: "one",
    record: "lead-1",
    revision: "1",
    data: {
      review_status: "accepted",
      contact_scope: "Named person",
      company: "North",
      name: "Rae",
      named_work_email: "rae@example.org",
      predicted_work_email: "hidden@example.org",
    },
  };
  const { draft } = prepareHandoff(source);
  assert.equal(draft.parties[0].name, "Rae");
  assert.ok(!JSON.stringify(draft).includes("hidden@example.org"));
  assert.throws(() =>
    prepareHandoff({
      ...source,
      data: { ...source.data, review_status: "pending" },
    }),
  );
  assert.throws(() =>
    prepareHandoff({
      ...source,
      data: { ...source.data, named_work_email: "" },
    }),
  );
});
test("business and workforce proposals bind review and an approver without routing", () => {
  for (const source of ["Business-Core", "AI Workforce"]) {
    const data = {
      title: "Work order",
      body: "Confirm scope",
      kind: "Consulting",
      company: "Borough",
      approver: { name: "Rae", email: "rae@example.org" },
    };
    const staged = prepareHandoff({
      source,
      workspace: "one",
      record: "work-1",
      revision: "1",
      data,
    });
    assert.deepEqual(
      staged.draft.parties.map((p) => p.role),
      ["approver"],
    );
    staged.draft.body = "Edited since review";
    assert.throws(() => staged.accept(staged.digest));
  }
});
