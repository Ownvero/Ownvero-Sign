import { readFileSync } from "node:fs";
import fontkit from "@pdf-lib/fontkit";
import { type PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";

export const sheet = {
  width: 595.28,
  height: 841.89,
  margin: 56,
  top: 86,
  bottom: 765,
};
export const contentWidth = sheet.width - sheet.margin * 2;
export const ink = rgb(0.095, 0.151, 0.145);
export const muted = rgb(0.3, 0.37, 0.36);
export const accent = rgb(0.02, 0.34, 0.27);
export const hairline = rgb(0.81, 0.85, 0.83);
export const tint = rgb(0.94, 0.963, 0.954);

const fontBytes = {
  regular: readFileSync("assets/NotoSans-Regular.ttf"),
  bold: readFileSync("assets/NotoSans-Bold.ttf"),
  script: readFileSync("assets/GreatVibes-Regular.ttf"),
};

export async function documentFonts(doc: PDFDocument) {
  doc.registerFontkit(fontkit);
  // Subsetting the bundled Noto faces loses visible glyphs in Poppler even with a correct text map.
  const embed = (face: keyof typeof fontBytes) =>
    doc.embedFont(fontBytes[face], {
      subset: false,
      features: { liga: false },
    });
  const regular = await embed("regular");
  const bold = await embed("bold");
  return { regular, bold };
}
export async function scriptFont(doc: PDFDocument) {
  return doc.embedFont(fontBytes.script, { subset: true });
}
export type Fonts = Awaited<ReturnType<typeof documentFonts>>;

const glyphs = new WeakMap<PDFFont, Set<number>>();
export function supports(font: PDFFont, value: string) {
  let codes = glyphs.get(font);
  if (!codes) {
    codes = new Set(font.getCharacterSet());
    glyphs.set(font, codes);
  }
  for (const char of value)
    if (!codes.has(char.codePointAt(0) as number)) return false;
  return true;
}
export function printable(font: PDFFont, value: string) {
  const text = value.normalize("NFC").replace(/[\t\r\n]/g, " ");
  if (!supports(font, text))
    throw new RangeError(
      "Some characters cannot be displayed in the document font. Use Latin, Greek or Cyrillic text, or import a rendered page.",
    );
  return text;
}
export function label(
  page: PDFPage,
  value: string,
  x: number,
  top: number,
  font: PDFFont,
  size: number,
  color = ink,
) {
  page.drawText(printable(font, value), {
    x,
    y: page.getHeight() - top - size,
    font,
    size,
    color,
  });
}
export function rule(
  page: PDFPage,
  top: number,
  x = sheet.margin,
  width = contentWidth,
) {
  const y = page.getHeight() - top;
  page.drawLine({
    start: { x, y },
    end: { x: x + width, y },
    thickness: 0.75,
    color: hairline,
  });
}

type Span = { text: string; font: PDFFont; width: number };
type Line = Span[];
// Measure with the embedded fonts. Only split a word when it is wider than the entire line.
export function wrap(
  text: string,
  fonts: Fonts,
  size: number,
  width: number,
  bold = false,
  markup = false,
) {
  const lines: Line[] = [[]];
  let line = lines[0],
    used = 0,
    space = false;
  function next() {
    line = [];
    lines.push(line);
    used = 0;
    space = false;
  }
  function put(word: string, font: PDFFont) {
    const length = font.widthOfTextAtSize(word, size);
    const gap = space && used ? font.widthOfTextAtSize(" ", size) : 0;
    if (used + gap + length > width && used) next();
    if (length > width) {
      if (word.length <= 1)
        throw new RangeError("A table column is too narrow.");
      for (const c of word) put(c, font);
      return;
    }
    const previous = line.at(-1);
    const prefix = space && used ? " " : "";
    const amount = length + (prefix ? gap : 0);
    if (previous?.font === font) {
      previous.text += prefix + word;
      previous.width += amount;
    } else line.push({ text: prefix + word, width: amount, font });
    used += amount;
    space = false;
  }
  const segments = markup ? text.split(/(\*\*[^*]+\*\*)/g) : [text];
  for (const [index, value] of segments.entries()) {
    const strong = index % 2 === 1;
    const font = bold || strong ? fonts.bold : fonts.regular;
    for (const token of printable(
      font,
      strong ? value.slice(2, -2) : value,
    ).match(/\s+|\S+/gu) ?? []) {
      if (token.trim()) put(token, font);
      else space = true;
    }
  }
  return lines;
}
export function paint(
  page: PDFPage,
  line: Line,
  x: number,
  top: number,
  size: number,
  color = ink,
) {
  for (const span of line) {
    label(page, span.text, x, top, span.font, size, color);
    x += span.width;
  }
}
export function textSheet(
  doc: PDFDocument,
  fonts: Fonts,
  header: string,
  footer: string,
  highlight = accent,
) {
  const page = doc.addPage([sheet.width, sheet.height]);
  const { margin } = sheet;
  if (header) {
    const lines = wrap(header, fonts, 9, contentWidth, true);
    if (lines.length > 2)
      throw new RangeError("Shorten the page header to two lines.");
    lines.forEach((line, i) => {
      paint(page, line, margin, 32 + 12 * i, 9, highlight);
    });
    rule(page, 62);
  }
  rule(page, 786);
  const lines = wrap(footer, fonts, 8, contentWidth - 60);
  if (lines.length > 2)
    throw new RangeError("Shorten the page footer to two lines.");
  lines.forEach((line, i) => {
    paint(page, line, margin, 795 + 11 * i, 8, muted);
  });
  const number = String(doc.getPageCount()).padStart(2, "0");
  label(
    page,
    number,
    sheet.width - margin - fonts.bold.widthOfTextAtSize(number, 9),
    795,
    fonts.bold,
    9,
    highlight,
  );
  return page;
}

const available = new Set(fontkit.create(fontBytes.regular).characterSet);
export function validateText(value: string) {
  for (const char of value.normalize("NFC")) {
    if (!available.has(char.codePointAt(0) as number))
      throw new RangeError(
        "Use text supported by the document font (Latin, Greek or Cyrillic).",
      );
  }
}
