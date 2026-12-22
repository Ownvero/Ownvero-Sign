import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pdflibAddPlaceholder } from "@signpdf/placeholder-pdf-lib";
import { P12Signer } from "@signpdf/signer-p12";
import { SignPdf } from "@signpdf/signpdf";
import { PDFDocument, type PDFPage, type PDFFont } from "pdf-lib";
import { imageLoader } from "./pdf-images.js";
import {
  accent,
  contentWidth,
  documentFonts,
  ink,
  muted,
  paint,
  rule,
  scriptFont,
  sheet,
  supports,
  textSheet,
  validateText,
  wrap,
  type Fonts,
} from "./pdf-layout.js";

interface Completion {
  id: string;
  title: string;
  digest: string;
  chain: string;
  consent: string;
  participants: {
    name: string;
    email: string;
    role: string;
    at: string;
    mark: string;
  }[];
  fields: {
    type: string;
    page: number;
    x: number;
    y: number;
    w: number;
    h: number;
    value: string;
  }[];
}
type Box = { x: number; y: number; w: number; h: number };
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const isImage = (value: string) => value.startsWith("data:image/");
export async function validateMark(mark: string): Promise<void> {
  if (isImage(mark)) {
    if (mark.length > 1_400_000)
      throw new RangeError("Use a signature image smaller than 1 MB.");
    await imageLoader(await PDFDocument.create(), true)(mark);
    return;
  }
  if (!mark.trim() || mark.length > 90)
    throw new RangeError("Use a signature of 1 to 90 characters.");
  validateText(mark);
}

function placeText(
  page: PDFPage,
  text: string,
  font: PDFFont,
  box: Box,
  maxSize: number,
  minSize: number,
  center = false,
) {
  const value = text.normalize("NFC");
  const size = Math.min(
    maxSize,
    box.h * 0.67,
    (box.w * 0.94) / font.widthOfTextAtSize(value, 1),
  );
  if (size < minSize) return false;
  const x =
    box.x +
    (center ? (box.w - font.widthOfTextAtSize(value, size)) / 2 : box.w * 0.03);
  page.drawText(value, {
    x,
    y: box.y + (box.h - size * 0.72) / 2,
    font,
    size,
    color: ink,
  });
  return true;
}
function placeCheck(page: PDFPage, box: Box, checked: boolean) {
  const side = Math.min(box.w, box.h, 18) * 0.9;
  const x = box.x + (box.w - side) / 2;
  const y = box.y + (box.h - side) / 2;
  page.drawRectangle({
    x,
    y,
    width: side,
    height: side,
    borderColor: ink,
    borderWidth: 0.8,
  });
  if (!checked) return;
  const corner = { x: x + side * 0.4, y: y + side * 0.24 };
  page.drawLine({
    start: { x: x + side * 0.15, y: y + side * 0.5 },
    end: corner,
    thickness: side * 0.12,
    color: ink,
  });
  page.drawLine({
    start: corner,
    end: { x: x + side * 0.86, y: y + side * 0.8 },
    thickness: side * 0.12,
    color: ink,
  });
}

function signatureWriter(doc: PDFDocument, fonts: Fonts) {
  const images = imageLoader(doc, true);
  let script: PDFFont | undefined;
  return async (page: PDFPage, value: string, box: Box) => {
    if (isImage(value)) {
      const mark = await images(value);
      const { width, height } = mark.scaleToFit(box.w, box.h);
      page.drawImage(mark, {
        x: box.x + (box.w - width) / 2,
        y: box.y + (box.h - height) / 2,
        width,
        height,
      });
      return true;
    }
    validateText(value);
    script ??= await scriptFont(doc);
    const font = supports(script, value) ? script : fonts.regular;
    return placeText(page, value, font, box, 28, 7, true);
  };
}
type WriteMark = ReturnType<typeof signatureWriter>;

async function overlay(
  doc: PDFDocument,
  fonts: Fonts,
  fields: Completion["fields"],
  mark: WriteMark,
) {
  const references: string[] = [];
  for (const field of fields) {
    const { x, y, w, h, type, value } = field;
    if (
      !Number.isInteger(field.page) ||
      field.page < 1 ||
      field.page > doc.getPageCount() ||
      ![x, y, w, h].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0 ||
      x + w > 1.000001 ||
      y + h > 1.000001
    )
      throw new RangeError("A field is outside the document.");
    if (!value) continue;
    const page = doc.getPage(field.page - 1);
    const { width, height } = page.getSize();
    const box = {
      x: x * width,
      y: (1 - y - h) * height,
      w: w * width,
      h: h * height,
    };
    if (type === "checkbox") {
      if (!["true", "false"].includes(value))
        throw new RangeError("Invalid checkbox state.");
      placeCheck(page, box, value === "true");
      continue;
    }
    if (type === "signature") {
      if (await mark(page, value, box)) continue;
    } else {
      validateText(value);
      if (placeText(page, value, fonts.regular, box, 11, 6)) continue;
    }
    // Do not truncate a value or render it in microscopic type.
    const number = references.push(
      `Page ${field.page}  /  ${type}  /  ${value}`,
    );
    placeText(page, String(number), fonts.bold, box, 10, 0, true);
  }
  return references;
}

function evidencePage(
  doc: PDFDocument,
  fonts: Fonts,
  info: Completion,
  certificate: boolean,
) {
  return textSheet(
    doc,
    fonts,
    certificate
      ? "Ownvero Sign     /     AUDIT CERTIFICATE"
      : "Ownvero Sign     /     COMPLETION RECORD",
    `Envelope   ${info.id}`,
  );
}

async function appendEvidence(
  doc: PDFDocument,
  fonts: Fonts,
  info: Completion,
  mark: WriteMark,
  extra: string[],
  finalHash?: string,
) {
  const certificate = Boolean(finalHash);
  const next = () => evidencePage(doc, fonts, info, certificate);
  let page = next(),
    top = sheet.top;
  function room(height: number) {
    if (top + height > sheet.bottom) {
      page = next();
      top = sheet.top;
    }
  }
  function text(
    content: string,
    size: number,
    bold = false,
    color = ink,
    width = contentWidth,
  ) {
    const lines = wrap(content, fonts, size, width, bold);
    for (const line of lines) {
      room(size * 1.5);
      paint(page, line, sheet.margin, top, size, color);
      top += size * 1.5;
    }
  }
  text(
    certificate ? "Certificate of completion" : "Electronic signatures",
    22,
    true,
  );
  top += 6;
  text(info.title, 13, true, accent);
  top += 15;
  text("Consent", 10, true);
  text(info.consent, 9, false, muted);
  top += 12;
  for (const [description, value] of [
    ["Reviewed document", info.digest],
    ["Audit chain", info.chain],
    ...(finalHash ? [["Completed document", finalHash]] : []),
  ]) {
    room(31);
    text(`${description}   /   SHA-256`, 8, true, accent);
    text(value, 9);
    top += 6;
  }
  top += 14;
  rule(page, top);
  for (const person of info.participants) {
    const left = certificate ? contentWidth : contentWidth - 195;
    const name = person.name || person.email;
    const h =
      50 +
      wrap(name, fonts, 11, left, true).length * 16.5 +
      wrap(person.email, fonts, 9, left).length * 13.5;
    room(h);
    const start = top;
    top += 10;
    text(person.role.toUpperCase(), 8, true, accent);
    text(name, 11, true, ink, left);
    text(person.email, 9, false, muted, left);
    text(person.at, 8, false, muted, left);
    if (!certificate && person.mark) {
      const box = {
        x: sheet.width - sheet.margin - 177,
        y: sheet.height - start - h + 10,
        w: 177,
        h: h - 20,
      };
      if (!(await mark(page, person.mark, box))) {
        const lines = wrap(person.mark, fonts, 9, box.w);
        lines.forEach((line, i) => {
          paint(page, line, box.x, start + 10 + 12 * i, 9);
        });
      }
    }
    top = start + h;
    rule(page, top);
  }
  if (extra.length) {
    top += 16;
    room(40);
    text("Field values", 12, true);
    for (const [i, value] of extra.entries()) {
      top += 6;
      text(`${String(i + 1)}.    ${value}`, 9);
    }
  }
  if (certificate) {
    top += 18;
    text(
      "Compare the SHA-256 fingerprints with the exact files retained for this envelope. The record documents electronic decisions. It does not certify a participant’s legal identity.",
      8,
      false,
      muted,
    );
  }
}

async function finish(doc: PDFDocument, key: Buffer | undefined, time: Date) {
  if (!key) return Buffer.from(await doc.save());
  pdflibAddPlaceholder({
    pdfDoc: doc,
    reason: "Ownvero Sign document integrity",
    name: "Ownvero Sign operator",
    contactInfo: "",
    location: "",
    signingTime: time,
    signatureLength: 32768,
  });
  const bytes = await doc.save({ useObjectStreams: false });
  return new SignPdf().sign(
    bytes,
    new P12Signer(key, { passphrase: process.env.SEAL_PASSWORD || "" }),
    time,
  );
}

// Only internally generated review PDFs may enter this path. Validate the persisted digest before parsing.
export async function complete(
  source: Buffer,
  info: Completion,
): Promise<{ bytes: Buffer; certificate: Buffer; sealed: boolean }> {
  if (sha(source) !== info.digest || !/^[a-f0-9]{64}$/.test(info.chain))
    throw new RangeError("Review fingerprint or audit chain mismatch.");
  const key = process.env.SEAL_PATH
    ? await readFile(process.env.SEAL_PATH)
    : undefined;
  const now = new Date();
  const doc = await PDFDocument.load(source, { updateMetadata: false });
  const fonts = await documentFonts(doc, info.title);
  const mark = signatureWriter(doc, fonts);
  const extra = await overlay(doc, fonts, info.fields, mark);
  await appendEvidence(doc, fonts, info, mark, extra);
  const bytes = await finish(doc, key, now);
  const audit = await PDFDocument.create({ updateMetadata: false });
  audit.setTitle(`Certificate of completion • ${info.title}`);
  audit.setCreator("Ownvero Sign");
  const auditFonts = await documentFonts(audit, info.title);
  await appendEvidence(audit, auditFonts, info, mark, [], sha(bytes));
  const certificate = await finish(audit, key, now);
  return { bytes, certificate, sealed: Boolean(key) };
}
