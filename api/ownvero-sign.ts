import type { IncomingMessage, ServerResponse } from "node:http";
import { app } from "../server/app.js";
import { equal, init, origin } from "../server/db.js";
import { tick } from "../server/jobs.js";

// A warm instance can handle multiple requests while the first initialization runs.
let startup: Promise<void> | undefined;
function start() {
  startup ??= init().catch((error) => {
    startup = undefined;
    throw error;
  });
  return startup;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  const scheduled = req.url?.split("?", 1)[0] === "/api/cron";
  if (scheduled) {
    if (req.method !== "GET") {
      res.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    const secret = process.env.CRON_SECRET;
    if (
      !secret ||
      secret.length < 32 ||
      !equal(req.headers.authorization ?? "", `Bearer ${secret}`) ||
      (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production")
    ) {
      res.writeHead(401).end();
      return;
    }
  }
  try {
    if (!origin.startsWith("https://")) throw Error("HTTPS required");
    await start();
    if (scheduled) {
      await tick();
      res.writeHead(204).end();
      return;
    }
    await new Promise<void>((done) => {
      res.once("finish", done);
      res.once("close", done);
      app(req, res);
    });
  } catch {
    if (!res.headersSent) res.writeHead(503);
    res.end();
  }
}
