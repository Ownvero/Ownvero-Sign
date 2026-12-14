import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rule } from "../server/analysis.js";
import * as review from "../server/intelligence.js";

const letter =
  "## Services\nSupplier must deliver on 13 Feb 2032.\n\n" +
  "Prices rise by 10% annually.\nTotal GBP 4,100.30 per month\n" +
  "Payment is due 20 calendar days after receipt.\n" +
  "Give 30 days’ written notice of termination.\n" +
  "This agreement automatically renews each year.\n" +
  "Jurisdiction remains {{country}}.\n[page:0]";

test("extracts actual dates, notice, payment, risk and unresolved fields with original line numbers", () => {
  const result = review.analyse(letter, []);
  assert.equal(result.terms.find((t) => t.kind === "Notice")?.value, "30 days");
  assert.equal(
    result.terms.find((t) => t.kind === "Amount")?.value,
    "GBP 4,100.30",
  );
  assert.equal(
    result.terms.find((t) => t.kind === "Payment period")?.value,
    "20 calendar days",
  );
  assert.ok(result.terms.some((t) => t.line === 4 && t.value === "10%"));
  assert.ok(result.terms.some((t) => t.line === 2 && t.value === "2032-02-13"));
  assert.ok(result.risks.some((t) => t.line === 8));
  assert.ok(result.risks.some((t) => t.line === 9));
  assert.ok(result.missing.includes("Confidentiality"));
  for (const r of [...result.terms, ...result.risks, ...result.clauses]) {
    assert.equal(letter.split("\n")[r.line - 1], r.source);
  }
});

test("lexical questions return ranked original passages, and abstain on unrelated requests", () => {
  const text =
    "Fees may change.\n## Invoice amount\n" +
    letter +
    "\nInvoices are payable in 60 days.\nClient pays a monthly fee for support.";
  assert.equal(
    review.ask(text, "When are invoices payable?")[0].source,
    "Invoices are payable in 60 days.",
  );
  assert.equal(
    review.ask(text, "How much notice is required to terminate?")[0].line,
    9,
  );
  assert.equal(
    review.ask(text, "What is the monthly support fee?")[0].source,
    "Client pays a monthly fee for support.",
  );
  assert.deepEqual(
    review.ask(text, "Does the supplier need flood insurance?"),
    [],
  );
  assert.deepEqual(review.ask(text, "Who is it?"), []);
  assert.deepEqual(
    review.ask("## Termination\n[page:0]", "When can I terminate?"),
    [],
  );
  assert.equal(
    review.ask("Το ποσό είναι 300 EUR.\nAnnual fee.", "ποσό")[0].line,
    1,
  );
});

test("organisation rules require the complete approved line, preserving negation and punctuation", () => {
  const wording = "Parties may transfer property.",
    alternative = "Transfer is permitted.";
  const rules: Rule[] = [
    { kind: "require", label: "Transfer", wording, alternative },
    {
      kind: "flag",
      label: "Restricted wording",
      wording: "without consent",
      alternative: "",
    },
  ];
  const checks = (s: string) => review.analyse(s, rules).checks;
  assert.equal(checks(" " + wording + " ")[0].attention, false);
  assert.equal(checks(alternative)[0].match?.line, 1);
  assert.ok(checks("Not true: " + wording)[0].attention);
  assert.ok(checks("Parties may not transfer property.")[0].attention);
  assert.ok(checks("Transfer WITHOUT CONSENT.")[1].attention);
  assert.deepEqual(checks("")[0].match, undefined);
});
