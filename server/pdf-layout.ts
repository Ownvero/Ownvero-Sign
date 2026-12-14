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

const arabic = /\p{Script=Arabic}/u;
const hebrew = /\p{Script=Hebrew}/u;
export const rightToLeft = (value: string) =>
  arabic.test(value) || hebrew.test(value);

export async function documentFonts(doc: PDFDocument, text = "") {
  doc.registerFontkit(fontkit);
  // Subsetting the bundled Noto faces loses visible glyphs in Poppler even with a correct text map.
  const embed = (face: keyof typeof fontBytes) =>
    doc.embedFont(fontBytes[face], {
      subset: false,
      features: { liga: false },
    });
  const regular = await embed("regular");
  const bold = await embed("bold");
  async function pair(script: "Arabic" | "Hebrew") {
    const family = "assets/NotoSans" + script + "-";
    const normal = await doc.embedFont(readFileSync(family + "Regular.ttf"), {
      subset: false,
      features: { liga: false },
    });
    const heavy = await doc.embedFont(readFileSync(family + "Bold.ttf"), {
      subset: false,
      features: { liga: false },
    });
    return { regular: normal, bold: heavy };
  }
  return {
    regular,
    bold,
    arabic: arabic.test(text) ? await pair("Arabic") : undefined,
    hebrew: hebrew.test(text) ? await pair("Hebrew") : undefined,
  };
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
type Line = Span[] & { rtlWidth?: number };

// Fontkit shapes each right-to-left word. Position complete words from the
// right margin and keep Western numbers in left-to-right order. Refuse mixed
// writing systems and unsupported marks instead of guessing their positions.
function rtlLines(
  text: string,
  fonts: Fonts,
  size: number,
  width: number,
  bold: boolean,
) {
  const style = bold ? "bold" : "regular";
  const isArabic = arabic.test(text);
  const face = (isArabic ? fonts.arabic : fonts.hebrew)?.[style];
  const latin = fonts[style];
  const letters = isArabic
    ? /^[\u0621-\u063a\u0641-\u064a]+$/u
    : /^[\u05d0-\u05ea]+$/u;
  const invalid = () =>
    new RangeError(
      "Use plain Hebrew or Arabic words, spaces and Western numbers on a separate line. Remove mixed scripts, inline formatting and combining marks.",
    );
  if (!face) throw invalid();
  const lines: Line[] = [];
  const gap = face.widthOfTextAtSize(" ", size);
  let line: Line = [],
    used = 0;
  function finish() {
    line.rtlWidth = width;
    lines.push(line);
    line = [];
    used = 0;
  }
  const span = (text: string, font: PDFFont) => ({
    text: printable(font, text),
    font,
    width: font.widthOfTextAtSize(text, size),
  });
  for (const token of text.normalize("NFC").trim().split(/\s+/)) {
    const suffix = token.match(/[.,!?:،؛؟]$/u)?.[0];
    const word = suffix ? token.slice(0, -1) : token;
    const number = /^[0-9]+(?:[.,:-][0-9]+)*$/.test(word);
    if (!number && !letters.test(word)) throw invalid();
    const spans = [span(word, number ? latin : face)];
    if (suffix)
      spans.push(span(suffix, supports(latin, suffix) ? latin : face));
    const length = spans.reduce((sum, item) => sum + item.width, 0);
    if (length > width)
      throw new RangeError("Shorten this word or widen the column.");
    if (used && used + gap + length > width) finish();
    if (used) {
      spans[0].width += gap;
      used += gap;
    }
    line.push(...spans);
    used += length;
  }
  finish();
  return lines;
}

// Measure with the embedded fonts. Only split a word when it is wider than the entire line.
export function wrap(
  text: string,
  fonts: Fonts,
  size: number,
  width: number,
  bold = false,
  markup = false,
) {
  if (rightToLeft(text)) return rtlLines(text, fonts, size, width, bold);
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
  x += line.rtlWidth ?? 0;
  for (const span of line) {
    if (line.rtlWidth) x -= span.width;
    label(page, span.text, x, top, span.font, size, color);
    if (!line.rtlWidth) x += span.width;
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
