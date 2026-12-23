import { z } from "zod";
import { draftSchema, termsSchema } from "../shared/model.js";

const status = z.enum([
  "Draft",
  "In review",
  "Approved",
  "In progress",
  "Scheduled",
  "Completed",
  "Declined",
  "Voided",
  "Expired",
]);
const result = z.strictObject({
  id: z.uuid(),
  status,
  revision: z.int().positive(),
  evidence: z.enum(["none", "v1-archive", "v2-verified"]),
  finalSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
});
const page = z.object({
  documents: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        status,
        revision: z.int(),
        updated: z.string(),
        owner: z.string(),
        terms: termsSchema,
      }),
    )
    .max(100),
  nextCursor: z.string().nullable(),
});
const query = z.strictObject({
  q: z.string().max(150).optional(),
  status: status.optional(),
  limit: z.int().min(1).max(100).optional(),
  cursor: z.string().max(2048).optional(),
});
const createInput = z.strictObject({
  draft: draftSchema,
  parent: z.uuid().optional(),
});
export class OwnveroSignError extends Error {
  constructor(readonly status: number) {
    super(`Ownvero Sign request failed (HTTP ${status})`);
  }
}

// No custom fetch destinations or arbitrary headers. Refuse redirects before
// sending a credential, and keep remote error bodies out of logs.
export function ownveroSign(origin: string, key: string) {
  const server = new URL(origin);
  if (
    server.origin !== origin ||
    !(
      server.protocol === "https:" ||
      (server.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(server.hostname))
    )
  )
    throw Error("Use an HTTPS installation origin or loopback");
  if (!/^[\w-]{43}$/.test(key)) throw Error("Invalid Ownvero Sign service key");
  async function request(
    path: string,
    options?: { body?: string; key?: string; statusOnly?: boolean },
  ) {
    const response = await fetch(`${origin}/api/v1/documents${path}`, {
      method: options?.body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        authorization: `Bearer ${key}`,
        ...(options?.key
          ? {
              "idempotency-key": options.key,
              "content-type": "application/json",
            }
          : {}),
        ...(options?.statusOnly ? { "ownvero-sign-require-status-scope": "1" } : {}),
      },
      body: options?.body,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new OwnveroSignError(response.status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw Error("Missing response");
    const chunks: Buffer[] = [];
    let length = 0;
    const max = options?.statusOnly ? 1024 : 4 * 1024 * 1024;
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.length;
      if (length > max) {
        await reader.cancel();
        throw Error("Response exceeds limit");
      }
      chunks.push(Buffer.from(next.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  return {
    async status(id: string, statusOnly = false) {
      const checked = z.uuid().parse(id);
      const data = result.parse(
        await request(`/${checked}/status`, { statusOnly }),
      );
      if (data.id !== checked) throw Error("Document mismatch");
      return data;
    },
    async documents(filters: z.input<typeof query> = {}) {
      const params = new URLSearchParams();
      for (const [name, value] of Object.entries(query.parse(filters)))
        if (value !== undefined) params.set(name, String(value));
      return page.parse(await request(`?${params.toString()}`));
    },
    async createDraft(
      input: z.input<typeof createInput>,
      idempotencyKey: string,
    ) {
      const key = z
        .string()
        .regex(/^[a-zA-Z0-9._-]{8,120}$/)
        .parse(idempotencyKey);
      const body = JSON.stringify(createInput.parse(input));
      return z
        .strictObject({ id: z.uuid() })
        .parse(await request("", { key, body }));
    },
  };
}
