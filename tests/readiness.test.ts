import test from "node:test";
import assert from "node:assert/strict";
import { draftSchema, compile, validateReady } from "../shared/model.js";
import { issues, priorities, requiredAnswers } from "../shared/readiness.js";
const recipient = {
  name: "Morgan Lee",
  email: "m@example.org",
  role: "signer",
  otp: false,
  order: 1,
};
const field = {
  type: "date",
  label: "Date",
  x: 0.1,
  y: 0.1,
  w: 0.2,
  h: 0.05,
  page: 1,
  required: true,
  when: -1,
  options: "",
  party: 0,
};
test("a single send review includes missing values, field collisions, invalid terms and repeated addresses", () => {
  const d = draftSchema.parse({
    title: "Offer {{buyer}}",
    body: "The goods",
    parties: [recipient, recipient],
    fields: [field, { ...field, x: 0.28 }],
  });
  d.terms.effective = "2030-01-02";
  d.terms.end = "2030-01-01";
  assert.deepEqual(
    new Set(
      issues(d, 1, false, [])
        .filter((i) => i.block)
        .map((i) => i.tab),
    ),
    new Set(["Write", "Recipients", "Fields", "Terms"]),
  );
  const fixed = {
    ...d,
    title: "Offer",
    parties: d.parties.slice(0, 1),
    terms: { ...d.terms, end: "2030-02-01" },
  };
  assert.throws(() => validateReady(fixed, 1, false), /overlap/);
  fixed.fields[1].x = 0.3;
  assert.doesNotThrow(() => validateReady(fixed, 1, false));
  assert.equal(
    issues(fixed, 1, false, ["123456"]).filter((i) => i.block).length,
    0,
  );
  assert.equal(
    issues(fixed, 1, false, []).some((i) => !i.block && i.tab === "Recipients"),
    true,
  );
});
test("review detects a tracked value that differs from one-off pricing and reassesses after changes", () => {
  const d = draftSchema.parse({
    title: "Quote",
    body: "Terms",
    parties: [recipient],
    lines: [
      {
        name: "Work",
        price: "1.25",
        quantity: 4,
        tax: 20,
        discount: 0,
        period: "Once",
        included: true,
      },
    ],
  });
  d.terms.value = "5";
  assert.equal(
    issues(d, 1, true, []).some((i) => i.tab === "Pricing"),
    true,
  );
  d.terms.value = "6.00";
  assert.equal(
    issues(d, 1, true, []).some((i) => i.tab === "Pricing"),
    false,
  );
  assert.match(compile(d).body, /Total GBP 6.00/);
});
test("work queue prioritises overdue tasks, approval release, then renewals and pending drafts", () => {
  const doc = {
    id: "a",
    title: "Services",
    status: "Completed" as const,
    terms: { end: "2031-01-29", notice: 30 },
  };
  const list = priorities(
    [
      doc,
      { ...doc, id: "b", status: "Approved" },
      { ...doc, id: "c", status: "Draft" },
    ],
    [
      {
        id: "task1",
        title: "Report",
        due: "2030-11-30",
        doc: "a",
        done: false,
      },
      { id: "task2", title: "Closed", due: "2030-10-01", doc: "a", done: true },
    ],
    "2030-12-27",
  );
  assert.deepEqual(
    list.map((v) => v.kind),
    ["Overdue", "Ready to send", "Notice deadline", "Draft"],
  );
});
test("conditional recipient progress follows required answers and never counts a signature as a separate text input", () => {
  const d = draftSchema.parse({
    title: "Offer",
    fields: [
      { ...field, type: "checkbox" },
      { ...field, y: 0.3, when: 0 },
      { ...field, y: 0.7, type: "signature" },
    ],
  });
  const fields = d.fields.map((f, index) => ({ ...f, index }));
  assert.deepEqual(requiredAnswers(fields, {}), [0]);
  assert.deepEqual(requiredAnswers(fields, { 0: "true" }), [1]);
  assert.deepEqual(requiredAnswers(fields, { 0: "true", 1: "2030-01-02" }), []);
});
