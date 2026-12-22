import { rgb, PDFDocument, type PDFPage } from "pdf-lib";
import type { Draft } from "../shared/model.js";
import {
  accent,
  contentWidth,
  documentFonts,
  ink,
  paint,
  rule,
  rightToLeft,
  sheet,
  textSheet,
  tint,
  validateText,
  wrap,
} from "./pdf-layout.js";

import { drawFigure } from "./figure.js";
import { imageLoader } from "./pdf-images.js";

type Composition = Pick<
  Draft,
  | "body"
  | "title"
  | "header"
  | "footer"
  | "images"
  | "pageSizes"
  | "theme"
  | "imageDescriptions"
>;
const margin = sheet.margin;
const maxPages = 100;

export async function render(
  draft: Composition,
): Promise<{ bytes: Buffer; pages: number }> {
  if (draft.body.length > 100000)
    throw new RangeError("Keep the document below 100,000 characters.");
  if (!rightToLeft(draft.title)) validateText(draft.title);
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(draft.title);
  doc.setCreator("Ownvero Sign");
  const bright =
    draft.theme === "Maritime"
      ? rgb(0.09, 0.23, 0.47)
      : draft.theme === "Graphite"
        ? ink
        : accent;
  const background =
    draft.theme === "Maritime"
      ? rgb(0.92, 0.95, 0.99)
      : draft.theme === "Graphite"
        ? rgb(0.94, 0.94, 0.94)
        : tint;
  const descriptions: { page: number; text: string }[] = [];
  const fonts = await documentFonts(
    doc,
    [
      draft.title,
      draft.header,
      draft.body,
      draft.footer,
      ...Object.values(draft.imageDescriptions ?? {}),
    ].join("\n"),
  );
  if (rightToLeft(draft.title))
    wrap(draft.title, fonts, 24, contentWidth, true);
  const image = imageLoader(doc);
  let page: PDFPage | undefined;
  let top = sheet.top;
  function checkPage() {
    if (doc.getPageCount() >= maxPages)
      throw new RangeError("Keep the document to 100 pages or fewer.");
  }
  function room(height: number) {
    if (height > sheet.bottom - sheet.top)
      throw new RangeError("Split this row into shorter entries.");
    if (!page || top + height > sheet.bottom) {
      checkPage();
      page = textSheet(doc, fonts, draft.header, draft.footer, bright);
      top = sheet.top;
    }
    return page;
  }
  function paragraph(text: string, level = 4, markup = true) {
    const size = [24, 19, 15, 12, 10.5][level];
    const leading = size * 1.5;
    const lines = wrap(text, fonts, size, contentWidth, level < 4, markup);
    if (level < 4 && top !== sheet.top) top += 8;
    for (const [i, line] of lines.entries()) {
      const target = room(
        leading + (level < 4 || (!i && lines.length > 1) ? 20 : 0),
      );
      paint(
        target,
        line,
        margin,
        top,
        size,
        level === 3 || (draft.theme && draft.theme !== "Classic" && level < 3)
          ? bright
          : ink,
      );
      top += leading;
    }
    top += level === 0 ? 16 : 6;
  }
  function cells(values: string[], table: boolean, heading = false) {
    if (values.length > 8)
      throw new RangeError("Use up to eight columns per row.");
    const width = contentWidth / values.length;
    const size = table ? 9 : 10.5;
    const rows = values.map((value) =>
      wrap(value, fonts, size, width - 18, heading, true),
    );
    const leading = size * 1.5;
    const height = 14 + Math.max(...rows.map((row) => row.length)) * leading;
    const target = room(height);
    if (heading)
      target.drawRectangle({
        x: margin,
        y: sheet.height - top - height,
        width: contentWidth,
        height,
        color: background,
      });
    for (const [column, lines] of rows.entries()) {
      lines.forEach((line, i) => {
        paint(
          target,
          line,
          margin + column * width + (table ? 9 : 0),
          top + 6 + i * leading,
          size,
          heading ? accent : ink,
        );
      });
    }
    top += height;
    if (table) rule(target, top);
  }
  const lines = draft.body.split(/\r?\n/).map((s) => s.trim());
  const first = lines.find(Boolean) ?? "";
  if (
    !first.startsWith("[page:") &&
    first.replace(/^#+\s+/, "") !== draft.title
  )
    paragraph(draft.title, 0, false);
  let table = false;
  for (const line of lines) {
    const isRow = line.startsWith("|") && line.endsWith("|") && line.length > 2;
    if (isRow) {
      const values = line.slice(1, -1).split("|");
      if (!values.every((cell) => /^\s*:?-{3,}:?\s*$/.test(cell)))
        cells(values, true, !table);
      table = true;
      continue;
    }
    if (table) {
      top += 12;
      table = false;
    }
    if (!line) {
      top += 7;
      continue;
    }
    if (line === "---") {
      page = undefined;
      top = sheet.top;
      continue;
    }
    const graphic = /^\[(image|page):(\d+)\]$/.exec(line);
    if (graphic) {
      const index = Number(graphic[2]);
      const asset = await image(draft.images[index]);
      const description = draft.imageDescriptions?.[index]
        ?.trim()
        .normalize("NFC")
        .replace(/\s+/g, " ");
      if (graphic[1] === "page") {
        checkPage();
        const size = draft.pageSizes?.[graphic[2]];
        const { width, height } =
          size ?? asset.scaleToFit(sheet.height, sheet.height);
        if (
          size &&
          Math.abs(asset.width / asset.height / (width / height) - 1) > 0.015
        )
          throw new RangeError(
            "Import this page again to match its original dimensions.",
          );
        if (Math.min(width, height) < 150)
          throw new RangeError("The page is too narrow to use as a document.");
        drawFigure(
          doc.addPage([width, height]),
          asset,
          { x: 0, y: 0, width, height },
          description,
        );
        page = undefined;
        top = sheet.top;
      } else {
        const { width, height } = asset.scaleToFit(
          Math.min(contentWidth, asset.width),
          Math.min(355, asset.height),
        );
        const target = room(height);
        drawFigure(
          target,
          asset,
          {
            x: margin + (contentWidth - width) / 2,
            y: sheet.height - top - height,
            width,
            height,
          },
          description,
        );
        top += height + 12;
      }
      if (description)
        descriptions.push({ page: doc.getPageCount(), text: description });
      continue;
    }
    if (line.includes(" || ")) {
      cells(line.split(" || "), false);
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) paragraph(heading[2], heading[1].length);
    else paragraph(line.replace(/^[-*] /, "• "));
  }
  if (descriptions.length) {
    page = undefined;
    top = sheet.top;
    paragraph("Image descriptions", 1, false);
    for (const [index, item] of descriptions.entries()) {
      paragraph(
        "Page " + item.page + " · Description " + (index + 1),
        3,
        false,
      );
      paragraph(item.text, 4, false);
    }
  }
  if (!doc.getPageCount()) throw new RangeError("Add a page before sending.");
  return { bytes: Buffer.from(await doc.save()), pages: doc.getPageCount() };
}

export { complete, validateMark } from "./pdf-completion.js";
export { validateText } from "./pdf-layout.js";
