// Single-use import. The parent validates every response, including image bounds.
// Keeping parsing dependencies dynamic lets the kernel expose just one format.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const preserve = { preserve: true };
process.env.DISABLE_SYSTEM_FONTS_LOAD = "1";
process.env.RAYON_NUM_THREADS = "1";

async function pdf(input: Buffer) {
  if (!input.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw Error();
  const byteRange = input.includes("/ByteRange");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = dirname(
    createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
  );
  const job = getDocument({
    data: Uint8Array.from(input),
    maxImageSize: 16_000_000,
    stopAtErrors: true,
    useWasm: false,
    useSystemFonts: false,
    useWorkerFetch: false,
    disableFontFace: true,
    enableXfa: false,
    verbosity: 0,
    standardFontDataUrl: join(root, "standard_fonts") + "/",
    cMapUrl: join(root, "cmaps") + "/",
    cMapPacked: true,
  });
  try {
    const file = await job.promise;
    if (file.numPages > 45) throw Error();
    const { info } = (await file.getMetadata()) as {
      info: Record<string, unknown>;
    };
    if (
      byteRange ||
      info.IsSignaturesPresent ||
      info.IsAcroFormPresent ||
      info.IsXFAPresent ||
      (await file.getSignatures())?.length ||
      (await file.hasJSActions()) ||
      (await file.getAttachments())
    )
      return preserve;
    const factory = file.canvasFactory as {
      create(width: number, height: number): { canvas: HTMLCanvasElement };
    };
    const pages = [];
    let length = 0;
    for (let i = 1; i <= file.numPages; i++) {
      const page = await file.getPage(i);
      if ((await page.getAnnotations()).length) return preserve;
      const { width, height } = page.getViewport({ scale: 1 });
      if (Math.min(width, height) < 150 || Math.max(width, height) > 2400)
        throw Error();
      const viewport = page.getViewport({
        scale: Math.min(1550 / Math.max(width, height), 2.5),
      });
      const { canvas } = factory.create(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height),
      );
      await page.render({ canvas, viewport }).promise;
      const image = canvas.toDataURL("image/jpeg", 0.93);
      const content = await page.getTextContent();
      const text = content.items
        .flatMap((item) => ("str" in item ? [item.str] : []))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      length += image.length + text.length;
      if (length > 18_000_000 || text.length > 80_000) throw Error();
      pages.push({ width, height, image, text });
      page.cleanup();
      canvas.width = 0;
    }
    return { pages };
  } finally {
    await job.destroy();
  }
}

async function word(input: Buffer) {
  const { unzipSync } = await import("fflate");
  const { SaxesParser } = await import("saxes");
  const document = "word/document.xml";
  let count = 0,
    entries = 0,
    restricted = false;
  const archive = unzipSync(input, {
    filter: (file) => {
      if (++entries > 2000) throw Error();
      if (
        /(_xmlsignatures|vbaProject\.bin|word\/comments|word\/embeddings)/i.test(
          file.name,
        )
      )
        restricted = true;
      if (file.name !== document) return false;
      if (
        ++count !== 1 ||
        file.originalSize > 3_000_000 ||
        file.originalSize < 1
      )
        throw Error();
      return true;
    },
  });
  const raw = archive[document];
  if (!raw || raw.length > 3_000_000) throw Error();
  if (restricted) return preserve;
  const parser = new SaxesParser({ xmlns: true });
  const lines: string[] = [];
  const wordNS = [
    "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "http://purl.oclc.org/ooxml/wordprocessingml/main",
  ];
  let depth = 0,
    body = false,
    text = false;
  parser.on("doctype", () => {
    throw Error();
  });
  parser.on("opentag", (tag) => {
    const word = wordNS.includes(tag.uri);
    if (++depth > 128 || (depth === 1 && (!word || tag.local !== "document")))
      throw Error();
    if (!word) return;
    if (tag.local === "body") body = true;
    if (!body) return;
    if (
      [
        "del",
        "ins",
        "moveTo",
        "moveFrom",
        "altChunk",
        "fldSimple",
        "fldChar",
        "instrText",
        "vanish",
      ].includes(tag.local)
    )
      restricted = true;
    if (tag.local === "p") lines.push("");
    if (lines.length && tag.local === "t") text = true;
    if (lines.length && ["tab", "br", "cr"].includes(tag.local))
      lines[lines.length - 1] += tag.local === "tab" ? " " : "\n";
  });
  parser.on("closetag", (tag) => {
    depth--;
    if (!wordNS.includes(tag.uri)) return;
    if (tag.local === "body") body = false;
    if (tag.local === "t") text = false;
  });
  parser.on("text", (s) => {
    if (text) lines[lines.length - 1] += s;
  });
  parser.write(new TextDecoder("utf-8", { fatal: true }).decode(raw)).close();
  if (restricted) return preserve;
  const result = lines.join("\n");
  if (!result.trim() || result.length > 80_000) throw Error();
  // Imported business text must not execute template directives.
  if (/\{\{|\}\}|^\s*\[(image|page):\d+\]\s*$/m.test(result)) return preserve;
  return { text: result };
}

async function main() {
  const format = process.argv[2];
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > (format === "pdf" ? 16_000_000 : 10_000_000)) throw Error();
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks, total);
  const result = format === "pdf" ? await pdf(input) : await word(input);
  process.stdout.write(JSON.stringify(result));
}
main().catch(() => {
  process.exitCode = 1;
});
