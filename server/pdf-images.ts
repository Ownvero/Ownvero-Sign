import type { PDFDocument, PDFImage } from "pdf-lib";
import { decodeImage, ImageQueue } from "./image-process.js";
import { imageSize } from "./image-header.js";

const queue = new ImageQueue();

// Never ask an image decoder to select a loader solely from a user-provided MIME type.
export function imageLoader(document: PDFDocument, signature = false) {
  const seen = new Map<string, PDFImage>();
  let pixels = 0;
  return async (url: string | undefined) => {
    if (!url || url.length > 6_000_000)
      throw new RangeError("This image is missing or too large.");
    const cached = seen.get(url);
    if (cached) return cached;
    const match = /^data:image\/(png|jpeg);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(
      url,
    );
    if (!match) throw new RangeError("Use a PNG or JPEG image.");
    return queue.run(async () => {
      const data = Buffer.from(match[2], "base64");
      if (signature && data.byteLength > 1_048_576)
        throw new RangeError("Use a signature image smaller than 1 MB.");
      const format = match[1] === "png" ? "png" : "jpeg";
      pixels += imageSize(data, format, signature ? 4_000_000 : 16_000_000);
      if (pixels > 120_000_000)
        throw new RangeError("Use fewer or smaller images.");
      try {
        const output = await decodeImage(data, signature);
        const type = output[0] === 0x89 ? "png" : "jpeg";
        const bound = signature ? 1024 : 2600;
        imageSize(output, type, bound * bound, bound);
        const bytes =
          output.byteOffset === 0 ? output : Uint8Array.from(output);
        const asset =
          type === "png"
            ? await document.embedPng(bytes)
            : await document.embedJpg(bytes);
        seen.set(url, asset);
        return asset;
      } catch {
        throw new RangeError(
          "Use a smaller, valid, single-frame PNG or JPEG image.",
        );
      }
    });
  };
}
