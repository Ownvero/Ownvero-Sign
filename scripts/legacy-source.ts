import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type pg from "pg";
import { sha } from "../server/db.js";

export function sorted(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(sorted).join(",")}]`;
  return `{${Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${sorted(v)}`)
    .join(",")}}`;
}

// Match the V1.2 event format, including its camel-case property names and integer times.
export function checkChain(events: pg.QueryResultRow[], completed = true) {
  let previous: string | null = null,
    position = 0,
    unchained = 0;
  for (const row of events) {
    if (
      row.sequence === null &&
      row.row_hash === null &&
      row.prev_hash === null
    ) {
      unchained++;
      continue;
    }
    const fields = {
      actorEmail: row.actor_email,
      actorType: row.actor_type,
      createdAt: Number(row.created_at),
      envelopeId: row.envelope_id,
      event: row.event,
      id: row.id,
      ipAddress: row.ip_address,
      metadata: row.metadata,
      sequence: row.sequence,
      userAgent: row.user_agent,
    };
    const digest = sha(`${previous ?? ""}\n${sorted(fields)}`);
    if (
      row.sequence !== ++position ||
      row.prev_hash !== previous ||
      row.row_hash !== digest
    )
      throw new Error("V1 event chain mismatch");
    previous = digest;
  }
  if (completed && !events.some((e) => e.event === "completed"))
    throw new Error("Missing completion event");
  return { head: previous, chained: position, unchained };
}

export function fileReader(
  root: string,
  env: pg.QueryResultRow,
  kind: "envelopes" | "templates" = "envelopes",
) {
  const id = env.id;
  const files = new Map<string, { bytes: Buffer; sha: string }>();
  let total = 0;
  const read = async (key: string, hash?: string) => {
    const parts = key?.split("/");
    if (
      !parts ||
      parts.some(
        (part) => !part || part === "." || part === ".." || part.includes("\\"),
      )
    )
      throw new Error("Invalid legacy path");
    const index = parts[0] === "orgs" ? 2 : 0;
    if (
      (index && parts[1] !== env.organization_id) ||
      parts[index] !== "users" ||
      (parts[index + 1] !== env.user_id &&
        !(kind === "envelopes" && env.handed_over_at)) ||
      parts[index + 2] !== kind ||
      parts[index + 3] !== id
    )
      throw new Error("Cross-tenant or mismatched file path");
    const path = join(root, key);
    if ((await realpath(path)) !== path)
      throw new Error("Refusing a symlink in legacy storage");
    const details = await stat(path);
    if (!details.isFile() || details.size > 128 * 1024 * 1024)
      throw new Error("Unsupported legacy object size or file type");
    total += details.size;
    if (total > 256 * 1024 * 1024)
      throw new Error("Legacy envelope exceeds archive memory limit");
    const bytes = await readFile(path);
    const digest = sha(bytes);
    if (hash !== undefined && digest !== hash)
      throw new Error("V1 file hash mismatch");
    files.set(key, { bytes, sha: digest });
    return bytes;
  };
  return { files, read };
}
