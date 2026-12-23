import { once } from "node:events";
import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { imageLoader } from "../server/pdf-images.js";

const png = async () =>
  sharp({
    create: { width: 32, height: 13, channels: 4, background: "#16694c" },
  })
    .png()
    .toBuffer();
const url = (bytes: Buffer, kind = "png") =>
  `data:image/${kind};base64,${bytes.toString("base64")}`;
test("rejects trailing bytes after the image and accepts an ordinary PNG afterwards", async () => {
  const load = imageLoader(await PDFDocument.create());
  const data = await png();
  await assert.rejects(
    load(
      url(Buffer.concat([data, Buffer.from("Unexpected trailing material")])),
    ),
    RangeError,
  );
  const embedded = await load(url(data));
  assert.equal(embedded.width, 32);
  assert.equal(await load(url(data)), embedded);
});

test("native decoding runs in a separate process without inherited environment and strips image metadata", async () => {
  const { decodeImage, workerOptions } =
    await import("../server/image-process.js");
  const input = await sharp(await png())
    .withExif({ IFD0: { Artist: "Synthetic test author" } })
    .jpeg({ progressive: true })
    .toBuffer();
  const prior = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = "--not-a-real-node-option";
  try {
    const options = workerOptions();
    assert.deepEqual(Object.keys(options.env).sort(), [
      "MALLOC_ARENA_MAX",
      "UV_THREADPOOL_SIZE",
      "VIPS_CONCURRENCY",
    ]);
    assert.equal(options.killSignal, "SIGKILL");
    const result = await decodeImage(input, false);
    const meta = await sharp(result).metadata();
    assert.equal(meta.width, 32);
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.exif, undefined);
  } finally {
    if (prior === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = prior;
  }
});

test("at most two decoder jobs run at once and excessive pending uploads fail promptly", async () => {
  const { ImageQueue } = await import("../server/image-process.js");
  const queue = new ImageQueue();
  let started = 0;
  let finish = () => {};
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const held = Array.from({ length: 10 }, () =>
    queue.run(async () => {
      started++;
      await gate;
    }),
  );
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(started, 2);
    await assert.rejects(
      queue.run(async () => {}),
      RangeError,
    );
  } finally {
    finish();
    await Promise.all(held);
  }
  assert.equal(started, 10);
  await assert.rejects(
    queue.run(async () => {
      throw new Error();
    }),
  );
  assert.equal(await queue.run(async () => "ready"), "ready");
});

test("animated, oversize, mismatched, truncated and corrupt images fail safely", async () => {
  const { imageSize } = await import("../server/image-header.js");
  const data = await png();
  const animated = Buffer.from(data);
  animated.write("acTL", animated.indexOf("IDAT"), "ascii");
  const oversized = Buffer.from(data);
  oversized.writeUInt32BE(5000, 16);
  oversized.writeUInt32BE(5000, 20);
  for (const bad of [animated, oversized, data.subarray(0, -1)])
    assert.throws(() => imageSize(bad, "png", 16_000_000), RangeError);
  const load = imageLoader(await PDFDocument.create());
  await assert.rejects(load(url(data, "jpeg")), RangeError);
  await assert.rejects(load("file:///image.png"), RangeError);
  const corrupt = Buffer.from(data);
  corrupt[corrupt.indexOf("IDAT") + 4] = 0;
  await assert.rejects(load(url(corrupt)), RangeError);
  assert.equal((await load(url(data))).height, 13);
});
test("a saturated queue drops expired requests before they can launch", async (t) => {
  const { ImageQueue } = await import("../server/image-process.js");
  const queue = new ImageQueue();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish = () => {};
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const active = [queue.run(() => gate), queue.run(() => gate)];
  let ran = false;
  const waiting = assert.rejects(
    queue.run(async () => {
      ran = true;
    }),
    RangeError,
  );
  t.mock.timers.tick(5001);
  await waiting;
  finish();
  await Promise.all(active);
  assert.equal(ran, false);
});

test(
  "Linux parser cannot reach the host listener or read the host workspace even without Node permissions",
  { skip: process.platform !== "linux" },
  async (t) => {
    const { createServer } = await import("node:net");
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { resolve } = await import("node:path");
    const { linuxParser, workerOptions } = await import("../server/parser.js");
    const server = createServer((socket) => socket.end()).listen(
      0,
      "127.0.0.1",
    );
    t.after(() => {
      server.close();
    });
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address === "object");
    const folder = await mkdtemp(resolve(tmpdir(), "ownvero-sign-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const probe = resolve(folder, "check.mjs");
    await writeFile(
      probe,
      `import {connect} from "node:net";
    import {existsSync} from "node:fs";
    if(existsSync(${JSON.stringify(resolve("README.md"))})||existsSync("/proc/1/environ"))process.exit(1);
    connect(${address.port},"127.0.0.1").on("connect",()=>process.exit(1)).on("error",()=>console.log("isolated"));`,
    );
    const { command, args } = linuxParser(probe, "document");
    const { stdout } = await promisify(execFile)(
      command,
      args.filter(
        (arg) => !arg.startsWith("--allow-") && arg !== "--permission",
      ),
      workerOptions(),
    );
    assert.equal(stdout.toString().trim(), "isolated");
  },
);
