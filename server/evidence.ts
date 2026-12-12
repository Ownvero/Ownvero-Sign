import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { auditSQL, check, mac, rows, sha, type DB, type Doc } from "./db.js";
import type { Draft } from "../shared/model.js";
const stable = (s: unknown) =>
  JSON.stringify(s, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
export const commitment = (id: string, digest: string, draft: Draft) =>
  mac(stable([id, digest, draft]));
function keys() {
  const key = createPrivateKey({
    format: "der",
    type: "pkcs8",
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      Buffer.from(mac("pactora-evidence-v1"), "base64url"),
    ]),
  });
  const publicKey = createPublicKey(key)
    .export({ format: "pem", type: "spki" })
    .toString();
  return { key, publicKey };
}
export async function audit(db: DB, id: string) {
  const events = await rows(db, auditSQL + "where d.id=$1 order by e.seq", [
    id,
  ]);
  let prev = "";
  for (const e of events) {
    check(
      e.prev === prev &&
        sha(JSON.stringify([prev, id, e.at, e.actor, e.event, e.detail])) ===
          e.hash,
      "Audit integrity check failed",
      409,
    );
    prev = e.hash;
  }
  return events;
}
export async function proof(
  db: DB,
  d: Doc,
  final: Buffer,
  certificate: Buffer,
) {
  const { key, publicKey } = keys();
  const payload = JSON.stringify({
    id: d.id,
    source: sha(d.source),
    final: sha(final),
    certificate: sha(certificate),
    commitment: d.commitment,
    events: await audit(db, d.id),
  });
  return {
    payload,
    publicKey,
    signature: sign(null, Buffer.from(payload), key).toString("base64"),
  };
}
export function verifyFiles(d: Doc) {
  if (d.source)
    check(sha(d.source) === d.digest, "Source integrity check failed", 409);
  if (d.commitment)
    check(
      d.commitment === commitment(d.id, d.digest, d.draft),
      "Routing integrity check failed",
      409,
    );
  if (d.final)
    check(sha(d.final) === d.fingerprint, "PDF integrity check failed", 409);
  if (d.proof) {
    const { payload, signature, publicKey } = d.proof;
    check(
      keys().publicKey === publicKey &&
        verify(
          null,
          Buffer.from(payload),
          publicKey,
          Buffer.from(signature, "base64"),
        ),
      "Evidence signature invalid",
      409,
    );
    const record = JSON.parse(payload);
    check(
      record.id === d.id &&
        record.commitment === d.commitment &&
        record.final === d.fingerprint &&
        record.certificate === sha(d.certificate),
      "Evidence mismatch",
      409,
    );
  } else check(!d.final || !d.commitment, "Missing evidence", 409);
}
