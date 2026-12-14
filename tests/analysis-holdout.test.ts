// Written after freezing the analyser at fd2e16b. These synthetic agreements
// stay outside the rules and development cases. Retain misses in the report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, ask, compare, extract } from "../server/analysis.js";

type Case = {
  name: string;
  text: string[];
  facts: string[];
  question: string;
  relevant: number;
  unsupported: string;
  replace: string;
};

const cases: Case[] = [
  {
    name: "Field services",
    text: [
      "## Meter reading",
      "The company shall inspect six meters on March 4, 2027.",
      "Price per visit is £245.50 plus tax.",
      "Records are retained for two years.",
    ],
    facts: ["2 Date 2027-03-04", "2 Obligation", "3 Amount £245.50"],
    question: "When must the company inspect meters?",
    relevant: 2,
    unsupported: "What is the price adjustment formula?",
    replace: "Only four meters require inspection.",
  },
  {
    name: "Software",
    text: [
      "Annual subscription USD 4,500.",
      "This licence renews automatically for one year.",
      "Subscribers may cancel with 45 days' prior notice.",
    ],
    facts: ["1 Amount USD 4,500", "3 Notice 45 days"],
    question: "How do subscribers cancel?",
    relevant: 3,
    unsupported: "What is the data retention period?",
    replace: "An account holder may cancel with written consent.",
  },
  {
    name: "Lease",
    text: [
      "Rent must be paid on the first day of the month.",
      "The deposit is 2500 EUR.",
      "The tenant shall give three months’ notice.",
    ],
    facts: [
      "1 Obligation",
      "2 Amount 2500 EUR",
      "3 Obligation",
      "3 Notice three months",
    ],
    question: "What is the deposit?",
    relevant: 2,
    unsupported: "What is the landlord's telephone number?",
    replace: "No deposit applies.",
  },
  {
    name: "Agency",
    text: [
      "The agent will deliver the cut by 14 Aug 2027.",
      "All intellectual property transfers on full payment.",
      "The royalty is 2.5% of revenue.",
    ],
    facts: ["1 Date 2027-08-14", "1 Obligation", "3 Rate 2.5%"],
    question: "When will intellectual property transfer?",
    relevant: 2,
    unsupported: "Does the royalty include publishing rights?",
    replace: "Intellectual property remains with the agent.",
  },
  {
    name: "Employment",
    text: [
      "Start date 2029-04-01.",
      "Base salary GBP 57,000 per annum.",
      "Notice period is 8 weeks.",
    ],
    facts: ["1 Date 2029-04-01", "2 Amount GBP 57,000", "3 Notice 8 weeks"],
    question: "How many weeks of notice?",
    relevant: 3,
    unsupported: "Which pension plan applies?",
    replace: "Notice period is 12 weeks.",
  },
  {
    name: "Procurement",
    text: [
      "The buyer agrees to pay within 21 business days of receipt.",
      "Shipments leave Oslo every Friday.",
      "Discount for early settlement is 1%.",
    ],
    facts: ["1 Obligation", "1 Payment period 21 business days", "3 Rate 1%"],
    question: "How quickly must the buyer pay?",
    relevant: 1,
    unsupported: "Is a shipment insured?",
    replace: "Net payment is due within 10 days.",
  },
  {
    name: "Confidentiality",
    text: [
      "Each party must safeguard all confidential files.",
      "Return every copy by 30 September 2028.",
      "Governing law is that of England and Wales.",
    ],
    facts: ["1 Obligation", "2 Obligation", "2 Date 2028-09-30"],
    question: "Which law governs the agreement?",
    relevant: 3,
    unsupported: "Are files encrypted?",
    replace: "The parties submit to Swiss law.",
  },
  {
    name: "Consulting",
    text: [
      "Consultants will provide progress notes every Wednesday.",
      "Invoices are payable within 14 days.",
      "Reimbursable expenses are capped at CAD 350.",
    ],
    facts: ["1 Obligation", "2 Payment period 14 days", "3 Amount CAD 350"],
    question: "What expenses are reimbursable?",
    relevant: 3,
    unsupported: "Is the travel rate per mile fixed?",
    replace: "Expenses are paid at cost.",
  },
  {
    name: "Translation",
    text: [
      "€1.250,50 on delivery.",
      "Acceptance is required by 5 November 2031.",
      "Please maintain the glossary.",
    ],
    facts: [
      "1 Amount €1.250,50",
      "2 Date 2031-11-05",
      "2 Obligation",
      "3 Obligation",
    ],
    question: "When is acceptance required?",
    relevant: 2,
    unsupported: "Who owns the copyright?",
    replace: "Acceptance is required within one week.",
  },
  {
    name: "Construction",
    text: [
      "The contractor is obliged to replace faulty parts.",
      "Works are suspended until 2028-02-29.",
      "The total cost is AUD 71,650.00.",
    ],
    facts: ["1 Obligation", "2 Date 2028-02-29", "3 Amount AUD 71,650.00"],
    question: "What is the total cost?",
    relevant: 3,
    unsupported: "What is the cost of replacement parts?",
    replace: "The total cost is AUD 63,900.",
  },
  {
    name: "Publishing",
    text: [
      "Authors undertake to deliver a manuscript by 17 July 2030.",
      "Any party may terminate on 60 calendar days written notice.",
      "The publisher may revise prices at its sole discretion.",
    ],
    facts: ["1 Obligation", "1 Date 2030-07-17", "2 Notice 60 calendar days"],
    question: "How much notice to terminate?",
    relevant: 2,
    unsupported: "How many copies will be printed?",
    replace: "Termination requires agreement in writing.",
  },
  {
    name: "Maintenance",
    text: [
      "[page:0]",
      "There is no automatic renewal.",
      "Support shall respond within 4 hours.",
      "Support shall respond within 4 hours.",
    ],
    facts: ["3 Obligation", "4 Obligation"],
    question: "Does this renew automatically?",
    relevant: 2,
    unsupported: "What is the support escalation policy?",
    replace: "Renewal is automatic for one year.",
  },
];

test("frozen rule evaluation reports exact extraction, citation fidelity, retrieval, abstention and clause changes", (t) => {
  let expected = 0,
    proposed = 0,
    correct = 0,
    retrieved = 0,
    abstained = 0,
    citations = 0,
    contrasts = 0;
  for (const c of cases) {
    const body = c.text.join("\n");
    const result = analyse(body, []);
    const candidates = extract(body);
    const hits = ask(body, c.question);
    const unsupported = ask(body, c.unsupported);
    for (const r of [
      ...result.terms,
      ...result.risks,
      ...result.clauses,
      ...candidates,
      ...hits,
      ...unsupported,
    ]) {
      citations++;
      assert.equal(r.source, c.text[r.line - 1], c.name);
    }
    const actual = new Set([
      ...result.terms.map((r) => [r.line, r.kind, r.value].join(" ")),
      ...candidates
        .filter((r) => r.kind === "Obligation")
        .map((r) => r.line + " Obligation"),
    ]);
    expected += c.facts.length;
    proposed += actual.size;
    correct += c.facts.filter((row) => actual.has(row)).length;
    if (hits[0]?.line === c.relevant) retrieved++;
    else t.diagnostic(c.name + " missed first passage");
    if (!unsupported.length) abstained++;
    else
      t.diagnostic(c.name + " returned a passage for an unsupported question");
    const revised = c.text.with(c.relevant - 1, c.replace);
    const diff = compare(body, revised.join("\n"));
    if (
      diff.added.length === 1 &&
      diff.removed.length === 1 &&
      diff.added[0].source === c.replace &&
      diff.removed[0].source === c.text[c.relevant - 1]
    )
      contrasts++;
    for (const fact of c.facts)
      if (!actual.has(fact)) t.diagnostic(c.name + " missed " + fact);
    for (const fact of actual)
      if (!c.facts.includes(fact)) t.diagnostic(c.name + " unexpected " + fact);
  }
  t.diagnostic(
    JSON.stringify({
      documents: cases.length,
      expected,
      proposed,
      correct,
      retrieved,
      abstained,
      citations,
      contrasts,
    }),
  );
  assert.ok(correct / proposed >= 0.8 && correct / expected >= 0.7);
  assert.ok(
    retrieved / cases.length >= 0.7 && abstained / cases.length >= 0.75,
  );
  assert.equal(contrasts, cases.length);
});
