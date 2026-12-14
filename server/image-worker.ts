// Single-use decoder. This entry point must remain self-contained for Node's
// native TypeScript loader in development and for the compiled JS deployment.
import sharp from "sharp";

async function decode() {
  const signature = process.argv[2] === "signature";
  const buffers: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > (signature ? 1_048_576 : 4_500_000)) throw Error();
    buffers.push(chunk);
  }
  const input = Buffer.concat(buffers, bytes);
  const format = input[0] === 0x89 ? "png" : "jpeg";
  sharp.cache(false);
  sharp.concurrency(1);
  sharp.block({ operation: ["VipsForeignLoad"] });
  sharp.unblock({
    operation: ["VipsForeignLoadPngBuffer", "VipsForeignLoadJpegBuffer"],
  });
  const decoder = sharp(input, {
    limitInputPixels: signature ? 4_000_000 : 16_000_000,
    failOn: "warning",
    unlimited: false,
  }).timeout({ seconds: 5 });
  const meta = await decoder.metadata();
  if (
    meta.format !== format ||
    (meta.pages ?? 1) > 1 ||
    meta.width > 10000 ||
    meta.height > 10000
  )
    throw Error();
  const bound = signature ? 1024 : 2600;
  decoder.autoOrient().resize({
    width: bound,
    height: bound,
    fit: "inside",
    withoutEnlargement: true,
  });
  if (signature) {
    const ink = await decoder
      .clone()
      .flatten({ background: "white" })
      .greyscale()
      .raw()
      .toBuffer();
    if (!ink.some((value) => value < 210)) throw Error();
  }
  const output =
    signature || meta.hasAlpha
      ? await decoder.png().toBuffer()
      : await decoder
          .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
          .toBuffer();
  process.stdout.write(output);
}

// V8 heap flags do not cover native allocations. This sampled RSS guard
// complements the independent parent deadline and explicit pixel bounds.
// Linux uses a kernel address-space limit, with no /proc in the namespace.
if (process.platform !== "linux")
  setInterval(() => {
    if (process.memoryUsage.rss() > 256 * 1024 * 1024) process.exit(1);
  }, 40).unref();
decode().catch(() => {
  process.exitCode = 1;
});
