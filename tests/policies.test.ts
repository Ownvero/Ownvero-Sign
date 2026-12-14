import { strict as assert } from "node:assert";
import { test } from "node:test";
import { applies } from "../server/policies.js";
import { emptyTerms, lineSchema } from "../shared/model.js";

test("approval thresholds include annualised charges and do not ignore missing or foreign values", () => {
  const rule = {
    name: "Spend review",
    kind: "service",
    department: "finance",
    minimum: "1200.00",
    risk: "Medium",
    currency: "GBP",
  } as const;
  const terms = {
    ...emptyTerms,
    kind: "Service",
    department: "Finance",
    value: "1199.99",
    risk: "Medium",
  } as const;
  const monthly = lineSchema.parse({
    name: "Service",
    quantity: 1,
    price: "100.00",
    period: "Monthly",
    discount: 0,
    tax: 0,
    included: true,
  });
  assert.equal(applies(rule, { terms, lines: [] }), false);
  assert.equal(applies(rule, { terms, lines: [monthly] }), true);
  assert.equal(
    applies(rule, { terms, lines: [{ ...monthly, included: false }] }),
    false,
  );
  assert.equal(
    applies(rule, { terms: { ...terms, risk: "Low" }, lines: [monthly] }),
    false,
  );
  assert.equal(
    applies(rule, {
      terms: { ...terms, department: "Design" },
      lines: [monthly],
    }),
    false,
  );
  assert.equal(
    applies(rule, { terms: { ...terms, currency: "EUR" }, lines: [] }),
    true,
  );
  assert.equal(applies(rule, { terms: emptyTerms, lines: [] }), true);
});
