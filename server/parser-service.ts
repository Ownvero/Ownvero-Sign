// Only started in the networkless parser service. No DB or credential access.
import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { kinds, localParser, socketPath } from "./parser.js";
import { ImageQueue } from "./image-process.js";
import { networkInterfaces } from "node:os";

if (
  process.platform !== "linux" ||
  process.env.DATABASE_URL ||
  process.env.SECRET ||
  Object.values(networkInterfaces())
    .flat()
    .some((info) => info && !info.internal)
)
  throw Error("Launch only in the isolated parser container.");

const queue = new ImageQueue();
const server = createServer({ requestTimeout: 10_000 }, async (req, res) => {
  const kind = kinds.find((value) => "/" + value === req.url);
  const size = Number(req.headers["content-length"]);
  if (
    req.method !== "POST" ||
    !kind ||
    !Number.isInteger(size) ||
    size <= 0 ||
    size > 16_000_000
  ) {
    res.writeHead(400).end();
    return;
  }
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const result = await queue.run(() =>
      localParser(Buffer.concat(chunks), kind, true),
    );
    res
      .writeHead(200, { "Content-Type": "application/octet-stream" })
      .end(result);
  } catch {
    res.writeHead(422).end();
  }
});
server.maxConnections = 10;
process.umask(0o077);
rmSync(socketPath, { force: true });
server.listen(socketPath);
