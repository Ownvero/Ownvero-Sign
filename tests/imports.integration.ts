import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { strToU8, zipSync } from "fflate";
import { randomUUID } from "node:crypto";
import { register, browser, url } from "./http.js";
import { pool, sha } from "../server/db.js";

test("source bytes outlive edits, stay private and are authenticated before release", async () => {
  const call = await register();
  const draft = { title: "Draft" };
  const { id } = await call("documents", { draft });
  const path = "documents/" + id + "/originals";
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 500]).drawText("Garden studio");
  const bytes = Buffer.from(await pdf.save());
  const input = {
    name: "Garden.pdf",
    kind: "pdf",
    revision: 1,
    content: bytes.toString("base64"),
  };
  const { original, pages } = await call(path, input);
  assert.equal(original.sha, sha(bytes));
  assert.equal(pages[0].width, 400);
  assert.equal(pages[0].height, 500);
  assert.match(pages[0].text, /Garden studio/);
  assert.match(pages[0].image, /^data:image\/jpeg;base64,/);
  assert.equal((await call(path, input)).original.id, original.id);
  const word = Buffer.from(
    zipSync({
      "word/document.xml": strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Scope &amp; terms</w:t></w:r></w:p></w:body></w:document>',
      ),
    }),
  );
  const imported = await call(path, {
    ...input,
    name: "Garden.docx",
    kind: "docx",
    content: word.toString("base64"),
  });
  assert.equal(imported.text, "Scope & terms");
  assert.deepEqual(await call(path + "/" + imported.original.id), word);
  await call("documents/" + id + "/save", {
    draft: { ...draft, body: "Changed" },
    revision: 1,
  });
  await call(path, input, 409);
  const download = path + "/" + original.id;
  await browser()(download, undefined, 401);
  const viewer = browser(),
    email = randomUUID() + "@example.org";
  const invite = await call("settings/invite", { email, role: "viewer" });
  await viewer("setup", {
    key: invite.key,
    email,
    name: "Reader",
    password: randomUUID(),
  });
  await viewer(download, undefined, 403);
  await viewer(path, undefined, 403);
  const service = await call("settings/key", { scope: "read" });
  const response = await fetch(url + "/api/" + download, {
    headers: { authorization: "Bearer " + service.key },
  });
  assert.equal(response.status, 403);
  const other = await register();
  await other(download, undefined, 404);
  await other(path, input, 404);
  assert.deepEqual(await call(download), bytes);
  assert.equal((await call(path)).length, 2);
  await pool.query("update originals set bytes=$2 where id=$1", [
    original.id,
    Buffer.from("changed"),
  ]);
  await call(download, undefined, 409);
  await pool.query(
    "update originals set bytes=$2,name='replacement.pdf' where id=$1",
    [original.id, bytes],
  );
  await call(download, undefined, 409);
});

test("protected PDFs and tracked Office edits stay intact, damaged uploads do not become originals", async () => {
  const call = await register();
  const { id } = await call("documents", { draft: { title: "Review" } });
  const path = "documents/" + id + "/originals";
  const post = (data: Uint8Array, kind = "pdf", status = 200) =>
    call(
      path,
      {
        kind,
        name: "review." + kind,
        revision: 1,
        content: Buffer.from(data).toString("base64"),
      },
      status,
    );
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([410, 520]);
  pdf.getForm().createTextField("Customer").addToPage(page);
  const form = Buffer.from(await pdf.save());
  const retained = await post(form);
  assert.equal(retained.original.preserved, true);
  assert.equal(retained.pages, undefined);
  assert.deepEqual(await call(path + "/" + retained.original.id), form);
  const archive = (xml: string) =>
    zipSync({ "word/document.xml": strToU8(xml) });
  const tracked = archive(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:ins><w:r><w:t>Review</w:t></w:r></w:ins></w:p></w:body></w:document>',
  );
  const only = await post(tracked, "docx");
  assert.equal(only.preserve, true);
  assert.equal(only.text, undefined);
  await post(archive("<!DOCTYPE test><test/>"), "docx", 400);
  await post(archive("x".repeat(3_000_001)), "docx", 400);
  await post(Buffer.from("%PDF-broken"), "pdf", 400);
  assert.equal((await call(path)).length, 2);
});
