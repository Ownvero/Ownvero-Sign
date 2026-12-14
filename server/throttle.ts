import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";
import { mac, origin, pool, type DB } from "./db.js";

// One clock and one atomic increment across all replicas. Hash before storage.
export async function consume(
  db: Pick<DB, "query">,
  scope: string,
  ip: string,
) {
  const bucket = mac("limit:" + scope + ":" + ip);
  const { rows } = await db.query<{ totalHits: number; resetTime: Date }>(
    `insert into rate_windows (bucket,hits,until_at) values ($1,1,clock_timestamp()+interval '60 seconds')
   on conflict(bucket) do update set
     hits=case when rate_windows.until_at<=excluded.until_at-interval '60 seconds' then 1 else rate_windows.hits+1 end,
     until_at=case when rate_windows.until_at<=excluded.until_at-interval '60 seconds' then excluded.until_at else rate_windows.until_at end
   returning hits as "totalHits",until_at as "resetTime"`,
    [bucket],
  );
  return rows[0];
}
export function limit(scope: string, max: number): RequestHandler {
  const message = { error: "Too many attempts. Try again shortly." };
  // Single-process desktop launch has no replicas. Use the shared store for HTTPS and Compose.
  if (origin.startsWith("http:") && process.env.SHARED_LIMITS !== "true")
    return rateLimit({
      windowMs: 60000,
      max,
      standardHeaders: true,
      legacyHeaders: false,
      message,
    });
  return async (req, res, next) => {
    const { totalHits, resetTime } = await consume(
      pool,
      scope,
      ipKeyGenerator(req.ip || "unknown"),
    );
    const wait = Math.max(
      1,
      Math.ceil((resetTime.getTime() - Date.now()) / 1000),
    );
    res.set({
      "RateLimit-Limit": String(max),
      "RateLimit-Remaining": String(Math.max(0, max - totalHits)),
      "RateLimit-Reset": String(wait),
    });
    if (totalHits > max) {
      res.set("Retry-After", String(wait)).status(429).json(message);
      return;
    }
    next();
  };
}
