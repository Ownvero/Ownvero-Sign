import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { render } from "../server/pdf.js";
import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { complete, validateMark, validateText } from "../server/pdf.js";

const draft = {
  title: "Conseil international • Συμφωνία",
  header: "ATELIER  |  Professional services",
  footer: "Commercial in confidence",
  body: [
    "## Allocation of work",
    "The supplier shall provide **a signed handover** before the close of each month.",
    "| Deliverable | Owner | Amount |",
    "| --- | --- | --- |",
    "| Advisory and inspection | Zoë Müller | € 122,40 |",
    "---",
    "### Authorisation",
    "Contractor || Заказчик",
    "François Lemaître || Елена Попова",
  ].join("\n"),
  images: [] as string[],
};

test("the same multilingual text, table and explicit break produce the same two review pages", async () => {
  const a = await render(draft);
  const b = await render(draft);
  assert.equal(a.pages, 2);
  assert.equal((await PDFDocument.load(a.bytes)).getPageCount(), 2);
  assert.ok(a.bytes.equals(b.bytes));
});

async function image() {
  const data = await sharp({
    create: { width: 300, height: 150, channels: 3, background: "#007054" },
  })
    .png()
    .toBuffer();
  return `data:image/png;base64,${data.toString("base64")}`;
}

test("an imported page keeps its landscape ratio and stays separate from following body text", async () => {
  const { bytes } = await render({
    ...draft,
    body: "[page:0]\n## Appendix\n[image:0]",
    images: [await image()],
  });
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  assert.equal(doc.getPageCount(), 2);
  assert.equal(page.getWidth() / page.getHeight(), 2);
});
test("invalid images and unsupported characters fail explicitly", async () => {
  for (const input of [
    { body: "[image:2]" },
    { body: "[page:0]", images: ["data:image/png;base64,ZmFrZQ=="] },
    { body: "🌁" },
    { body: "---\nHello\n".repeat(110) },
  ]) {
    await assert.rejects(render({ ...draft, ...input }), RangeError);
  }
});

const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const info = (bytes: Buffer) => ({
  id: "07e01c49-da46-4940-9e82-85f9ff02348f",
  title: draft.title,
  digest: digest(bytes),
  chain: "e".repeat(64),
  consent:
    "I have reviewed this document, agree to use electronic records and intend to sign.",
  participants: [
    {
      name: "Zoë Müller",
      email: "zoe@example.org",
      role: "signer",
      mark: "Zoë Müller",
      at: "2026-11-16T13:23:00.000Z",
    },
  ],
  fields: [
    {
      type: "signature",
      page: 2,
      x: 0.1,
      y: 0.55,
      w: 0.3,
      h: 0.1,
      value: "Zoë Müller",
    },
  ],
});

test("completion appends marks and produces a certificate without altering the frozen original", async () => {
  delete process.env.SEAL_PATH;
  const { bytes } = await render(draft);
  const data = info(bytes);
  const mark = await image();
  data.participants.push({
    ...data.participants[0],
    name: "José",
    email: "jose@example.org",
    mark,
  });
  data.fields.push({ ...data.fields[0], x: 0.55, value: mark });
  const output = await complete(bytes, data);
  assert.equal(digest(bytes), data.digest);
  assert.equal(output.sealed, false);
  assert.equal((await PDFDocument.load(output.bytes)).getPageCount(), 3);
  assert.equal((await PDFDocument.load(output.certificate)).getPageCount(), 1);
  await assert.rejects(
    complete(Buffer.concat([bytes, Buffer.from(" ")]), data),
    RangeError,
  );
  await assert.rejects(
    complete(bytes, { ...data, fields: [{ ...data.fields[0], page: 3 }] }),
    RangeError,
  );
});

test("real PDF byte ranges authenticate with an ephemeral operator key and fail after a byte changes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ownvero-sign-pdf-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.SEAL_PATH;
    delete process.env.SEAL_PASSWORD;
  });
  const ssl = (...args: string[]) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  ssl(
    "req",
    "-new",
    "-newkey",
    "rsa:2048",
    "-x509",
    "-sha256",
    "-days",
    "1",
    "-nodes",
    "-keyout",
    "key.pem",
    "-out",
    "cert.pem",
    "-subj",
    "/CN=Local PDF test",
  );
  ssl(
    "pkcs12",
    "-export",
    "-inkey",
    "key.pem",
    "-in",
    "cert.pem",
    "-out",
    "test.p12",
    "-passout",
    "pass:temporary",
    "-certpbe",
    "PBE-SHA1-3DES",
    "-keypbe",
    "PBE-SHA1-3DES",
  );
  process.env.SEAL_PATH = join(dir, "test.p12");
  process.env.SEAL_PASSWORD = "temporary";
  const { bytes } = await render(draft);
  const output = await complete(bytes, info(bytes));
  assert.equal(output.sealed, true);
  const { parse } = await import("../server/parser.js");
  for (const pdf of [output.bytes, output.certificate]) {
    assert.deepEqual(JSON.parse((await parse(pdf, "pdf")).toString()), {
      preserve: true,
    });
    const range = /\/ByteRange\s*\[0\s+(\d+)\s+(\d+)\s+(\d+)\]/.exec(
      pdf.toString("latin1"),
    );
    assert.ok(range);
    const [end, start, len] = range.slice(1).map(Number);
    assert.equal(start + len, pdf.length);
    const cms = Buffer.from(pdf.subarray(end + 1, start - 1).toString(), "hex");
    writeFileSync(join(dir, "signed.der"), cms);
    const document = Buffer.concat([pdf.subarray(0, end), pdf.subarray(start)]);
    writeFileSync(join(dir, "content"), document);
    const verify = () =>
      ssl(
        "smime",
        "-verify",
        "-binary",
        "-inform",
        "DER",
        "-in",
        "signed.der",
        "-content",
        "content",
        "-noverify",
      );
    assert.ok(verify().equals(document));
    document[10] ^= 1;
    writeFileSync(join(dir, "content"), document);
    assert.throws(verify);
  }
  process.env.SEAL_PASSWORD = "wrong";
  await assert.rejects(complete(bytes, info(bytes)));
});
test("signature validation accepts supported scripts and rejects invalid input before recording a decision", async () => {
  validateText("Έλεγχος согласие café");
  await validateMark("Zoë");
  await validateMark(await image());
  await assert.rejects(validateMark("   "), RangeError);
  await assert.rejects(validateMark("data:image/png;base64,AAAA"), RangeError);
  assert.throws(() => validateText("🌁"), RangeError);
});
test("empty or transparent signature images are rejected", async () => {
  const b = await sharp({
    create: {
      width: 320,
      height: 120,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
  await assert.rejects(
    validateMark("data:image/png;base64," + b.toString("base64")),
  );
});

test("imported page geometry survives scaling and prevents placement against a distorted rendition", async () => {
  const input = {
    ...draft,
    body: "[page:0]",
    images: [await image()],
    pageSizes: { 0: { width: 670, height: 335 } },
  };
  const { bytes } = await render(input);
  const page = (await PDFDocument.load(bytes)).getPage(0);
  assert.deepEqual(page.getSize(), { width: 670, height: 335 });
  input.pageSizes[0].height = 670;
  await assert.rejects(render(input), RangeError);
});

test("an image description follows its page in a visible and extractable appendix without shifting prior pages", async () => {
  const data = await image();
  const source = {
    ...draft,
    body: "[page:0]\n---\nFee payable on delivery",
    images: [data],
  };
  const plain = await render(source);
  const input = {
    ...source,
    imageDescriptions: {
      0: "Ground floor plan with two accessible entrances.",
    },
  };
  const withDescription = await render(input);
  assert.equal(withDescription.pages, plain.pages + 1);
  assert.notDeepEqual(withDescription.bytes, plain.bytes);
  const { parse } = await import("../server/parser.js");
  const result = JSON.parse(
    (await parse(withDescription.bytes, "pdf")).toString(),
  );
  assert.match(result.pages[1].text, /Fee payable on delivery/);
  assert.match(result.pages[2].text, /Page 1/);
  assert.match(result.pages[2].text, /two accessible entrances/);
});
