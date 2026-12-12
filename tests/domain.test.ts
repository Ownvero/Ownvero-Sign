import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftSchema,
  stage,
  compile,
  price,
  validateReady,
  type Party,
} from "../shared/model.js";
const party = (role: Party["role"], order = 1): Party => ({
  role,
  order,
  name: "A",
  email: role + "@example.org",
  otp: false,
});
test("approval gates parallel signing and later witnesses, copy never signs", () => {
  const people = [
    party("signer"),
    party("approver"),
    party("witness", 2),
    party("signer"),
    party("copy"),
  ];
  assert.deepEqual(stage(people, []), [1]);
  assert.deepEqual(stage(people, [1]), [0, 3]);
  assert.deepEqual(stage(people, [1, 0]), [3]);
  assert.deepEqual(stage(people, [1, 0, 3]), [2]);
  assert.deepEqual(stage(people, [1, 0, 3, 2]), []);
});
test("round each line tax half-up in pennies, honour deselection and use literal substitutions", () => {
  const d = draftSchema.parse({
    title: "Offer",
    body: "{{customer}}\n{{#extra}}Support{{/extra}}",
    variables: { customer: "A$&B" },
    lines: [
      {
        name: "Print",
        quantity: 3,
        price: "1.15",
        tax: 20,
        discount: 10,
        included: true,
        period: "Monthly",
      },
    ],
  });
  assert.equal(price(d.lines[0]), 373n);
  assert.match(compile(d).body, /A\$&B\n/);
  assert.match(compile(d).body, /3\.73/);
  d.lines[0].included = false;
  assert.doesNotMatch(compile(d).body, /Support|Print/);
  assert.throws(() => validateReady(d, 1, false));
});
