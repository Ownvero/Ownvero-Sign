// Consumer-side helper. Run in the receiving application with a separate inbox table.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { PoolClient } from "pg";
import { z } from "zod";

export function verifyWebhook(
  secret: string,
  headers: IncomingHttpHeaders,
  body: Buffer,
  now = Math.floor(Date.now() / 1000),
) {
  const delivery = z.uuid().parse(headers["ownvero-sign-id"]);
  const time = z
    .string()
    .regex(/^\d{10}$/)
    .parse(headers["ownvero-sign-time"]);
  const signature = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(headers["ownvero-sign-signature"]);
  if (secret.length < 32 || Math.abs(now - Number(time)) > 300)
    throw Error("Invalid secret or timestamp");
  const expected = createHmac("sha256", secret)
    .update(delivery + "." + time + ".")
    .update(body)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    throw Error("Invalid authentication tag");
  const event = z
    .strictObject({
      id: z.uuid(),
      event: z.enum(["sent", "completed"]),
      time: z.iso.datetime(),
    })
    .parse(JSON.parse(body.toString("utf8")));
  return { delivery, event };
}

export async function receiveWebhook(
  db: Pick<PoolClient, "query">,
  secret: string,
  headers: IncomingHttpHeaders,
  raw: Buffer,
) {
  const { delivery, event } = verifyWebhook(secret, headers, raw);
  const result = await db.query(
    "insert into ownvero_sign_inbox(delivery,event) values($1,$2) on conflict (delivery) do nothing",
    [delivery, event],
  );
  return { delivery, received: result.rowCount === 1 };
}
