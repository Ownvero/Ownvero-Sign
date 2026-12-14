import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { render, complete } from "../server/pdf.js";
import { createHash } from "node:crypto";
import { parse } from "../server/parser.js";

const example = {
  title: "הסכם שירות",
  header: "اتفاقية خدمات",
  body: "## הסכם שירות\nהצדדים מסכימים לתנאים הבאים.\n\n## اتفاقية خدمات\nيلتزم المورد بتسليم المواد في الموعد المحدد.\nمدة العقد 12 شهرا",
  footer: "חתימה",
  images: [] as string[],
};
test("single-script paragraphs remain visible on the frozen, signed and certificate PDFs", async () => {
  delete process.env.SEAL_PATH;
  const a = await render(example);
  assert((await render(example)).bytes.equals(a.bytes));
  const doc = await PDFDocument.load(a.bytes);
  assert.equal(doc.getPageCount(), 1);
  const outputs = await complete(a.bytes, {
    id: "657cb59d-9ef8-43b3-b846-663bbb10ba29",
    title: example.title,
    digest: createHash("sha256").update(a.bytes).digest("hex"),
    chain: "d".repeat(64),
    consent: "I agree.",
    participants: [
      {
        name: "Jamie",
        email: "jamie@example.org",
        role: "signer",
        at: "2030-08-01T12:00:00.000Z",
        mark: "Jamie",
      },
    ],
    fields: [],
  });
  for (const bytes of [a.bytes, outputs.bytes, outputs.certificate]) {
    const result = JSON.parse((await parse(bytes, "pdf")).toString());
    const text = result.pages[0].text.normalize("NFKC");
    assert.match(text, /הסכם/);
    if (bytes !== outputs.certificate) {
      assert.match(text, /خدمات/);
      assert.match(text, /مدة العقد 12 شهرا/);
    }
  }
  await assert.rejects(
    render({ ...example, body: "Latin הסכם mixed" }),
    RangeError,
  );
  await assert.rejects(render({ ...example, body: "عربي 21abc" }), RangeError);
});
