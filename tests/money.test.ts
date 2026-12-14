import { test } from "node:test";
import assert from "node:assert/strict";
import {
  amount,
  cents,
  compile,
  draftSchema,
  emptyTerms,
  totals,
} from "../shared/model.js";

test("money respects whole yen and thousandths, and recurring revenue excludes setup and optional lines", () => {
  const template = {
    title: "Studio",
    terms: { ...emptyTerms, currency: "KWD", value: "1.001" },
  };
  const line = {
    name: "Maintenance",
    price: "1.005",
    discount: 50,
    quantity: 1,
    tax: 20,
    period: "Monthly",
    included: true,
  };
  const d = draftSchema.parse({
    ...template,
    lines: [
      line,
      { ...line, price: "3", tax: 0, discount: 0, period: "Once" },
      { ...line, included: false },
    ],
  });
  assert.equal(cents("1.001", "KWD"), 1001n);
  assert.equal(amount(111n, "JPY"), "111");
  assert.match(compile(d).body, /0\.604/);
  assert.deepEqual(totals(d), {
    once: 3000n,
    monthly: 604n,
    annually: 0n,
    annualRecurring: 7248n,
    firstYear: 10248n,
  });
  assert.throws(() =>
    draftSchema.parse({ ...d, terms: { ...emptyTerms, currency: "JPY" } }),
  );
  assert.throws(() =>
    draftSchema.parse({
      ...template,
      terms: { ...template.terms, currency: "GBP" },
    }),
  );
  assert.throws(() => cents("0.001", "GBP"));
});
