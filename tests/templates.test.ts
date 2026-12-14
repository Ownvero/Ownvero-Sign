import { strict as assert } from "node:assert";
import { test } from "node:test";
import { compile, draftSchema } from "../shared/model.js";
import { templates } from "../client/templates.js";

test("guided library retains existing starting points and covers structured commercial and lifecycle drafts", () => {
  assert.deepEqual(
    templates.slice(0, 7).map((d) => d.title),
    [
      "Services agreement",
      "Mutual non-disclosure agreement",
      "Project proposal",
      "Offer of employment",
      "Purchase order",
      "Property inspection record",
      "Variation order",
    ],
  );
  const titles = new Set(templates.map((d) => d.title));
  assert.equal(titles.size, templates.length);
  for (const title of [
    "Recruitment assignment",
    "Statement of work",
    "Commercial order form",
    "Creative agency agreement",
    "Contract amendment",
    "Renewal agreement",
    "Quotation",
    "Supplier agreement",
  ])
    assert(titles.has(title), title);
  for (const draft of templates) {
    const keys = Array.from(
      draft.body.matchAll(/{{(\w+)}}/g),
      (match) => match[1],
    );
    assert(keys.includes("client") && keys.includes("provider"));
    const variables = Object.fromEntries(
      keys.map((key) => [
        key,
        key === "client" ? "Elm Gallery" : "Initial review",
      ]),
    );
    const output = compile(draftSchema.parse({ ...draft, variables }));
    assert.doesNotMatch(output.body, /\{\{|\}\}/);
    assert.match(output.body, /Elm Gallery/);
    assert(!draft.variables.client && draft.parties.length === 0);
  }
});
