import type { PDFDocument, PDFImage } from "pdf-lib";
import sharp from "sharp";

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
    const data = Buffer.from(match[2], "base64");
    if (signature && data.byteLength > 1_048_576)
      throw new RangeError("Use a signature image smaller than 1 MB.");
    const isPng = match[1] === "png";
    const magic = Buffer.from(isPng ? "89504e470d0a1a0a" : "ffd8ff", "hex");
    if (!data.subarray(0, magic.length).equals(magic))
      throw new RangeError("Invalid image format.");
    try {
      const decoder = sharp(data, {
        limitInputPixels: signature ? 4_000_000 : 16_000_000,
        failOn: "warning",
      });
      const meta = await decoder.metadata();
      pixels += meta.width * meta.height;
      if (
        meta.format !== match[1] ||
        (meta.pages ?? 1) > 1 ||
        pixels > 120_000_000 ||
        meta.width > 10000 ||
        meta.height > 10000
      )
        throw new Error();
      const bound = signature ? 1024 : 2600;
      decoder.autoOrient().resize({
        width: bound,
        height: bound,
        fit: "inside",
        withoutEnlargement: true,
      });
      if (signature) {
        const pixels = await decoder
          .clone()
          .flatten({ background: "white" })
          .greyscale()
          .raw()
          .toBuffer();
        if (!pixels.some((value) => value < 210))
          throw new RangeError("Empty image");
      }
      const asset =
        signature || meta.hasAlpha
          ? await document.embedPng(await decoder.png().toBuffer())
          : await document.embedJpg(
              await decoder
                .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
                .toBuffer(),
            );
      seen.set(url, asset);
      return asset;
    } catch {
      throw new RangeError(
        "Use a smaller, valid, single-frame PNG or JPEG image.",
      );
    }
  };
}
