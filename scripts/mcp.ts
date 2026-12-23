import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { z } from "zod";
import { ownveroSign } from "./sdk.js";

const tool = {
  name: "agreement_status",
  description:
    "Return the current status and evidence check for an allowed agreement UUID.",
  inputSchema: {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string", format: "uuid" } },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};
const rpc = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string(),
  id: z.union([z.int(), z.string().max(128)]).optional(),
  params: z.unknown().optional(),
});
const call = z.object({
  name: z.literal(tool.name),
  arguments: z.strictObject({ id: z.uuid() }),
});
const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export function statusServer(origin: string, key: string, documents: string[]) {
  const allowed = new Set(z.array(z.uuid()).min(1).max(500).parse(documents));
  const client = ownveroSign(origin, key);
  let initialized = false,
    ready = false;
  return async (line: string) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid JSON" },
      };
    }
    const message = rpc.safeParse(value);
    if (!message.success)
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid request" },
      };
    const { id, method, params } = message.data;
    if (id === undefined) {
      if (initialized && method === "notifications/initialized") ready = true;
      return;
    }
    const fail = (code: number, message: string) => ({
      jsonrpc: "2.0",
      id,
      error: { code, message },
    });
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    if (method === "ping") return ok({});
    if (method === "initialize" && !initialized) {
      const init = z.object({ protocolVersion: z.string() }).safeParse(params);
      if (!init.success) return fail(-32602, "Missing protocol version");
      const selected = init.data.protocolVersion;
      initialized = true;
      return ok({
        protocolVersion: versions.includes(selected) ? selected : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "ownvero-sign-status", version: "1.0.0" },
      });
    }
    if (!ready) return fail(-32600, "Initialize first");
    if (method === "tools/list") return ok({ tools: [tool] });
    if (method !== "tools/call") return fail(-32601, "Unknown method");
    const input = call.safeParse(params);
    if (!input.success)
      return fail(-32602, "Unknown tool or invalid arguments");
    const doc = input.data.arguments.id;
    const unavailable = () =>
      ok({
        isError: true,
        content: [{ type: "text", text: "Status unavailable" }],
      });
    if (!allowed.has(doc)) return unavailable();
    try {
      const { status, revision, evidence } = await client.status(doc, true);
      return ok({
        content: [
          {
            type: "text",
            text: JSON.stringify({ id: doc, status, revision, evidence }),
          },
        ],
      });
    } catch {
      return unavailable();
    }
  };
}

async function main() {
  const handle = statusServer(
    process.env.OWNVERO_SIGN_ORIGIN || "",
    process.env.OWNVERO_SIGN_STATUS_KEY || "",
    (process.env.OWNVERO_SIGN_DOCUMENT_IDS || "").split(","),
  );
  process.stdin.setEncoding("utf8");
  let pending = "";
  for await (const chunk of process.stdin) {
    pending += chunk;
    let index = pending.indexOf("\n");
    while (index >= 0) {
      if (index > 16384) throw Error("Frame too large");
      const reply = await handle(pending.slice(0, index));
      pending = pending.slice(index + 1);
      if (reply && !process.stdout.write(`${JSON.stringify(reply)}\n`))
        await once(process.stdout, "drain");
      index = pending.indexOf("\n");
    }
    if (pending.length > 16384) throw Error("Frame too large");
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch(() => {
    console.error(
      "Ownvero Sign status server stopped. Check configuration and input size.",
    );
    process.exitCode = 1;
  });
}
