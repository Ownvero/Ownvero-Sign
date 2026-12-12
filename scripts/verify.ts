// Standalone evidence checker. Its compiled file depends only on Node.js.
import { strict as assert } from "node:assert";
import { createHash, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
interface Proof {
  payload: string;
  publicKey: string;
  signature: string;
}
const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
export function verifyPackage(
  proof: Proof,
  expectedKey: string,
  files: Record<"source" | "final" | "certificate", Buffer>,
) {
  assert(
    proof.publicKey.trim() === expectedKey.trim(),
    "Unrecognised installation key",
  );
  assert(
    verify(
      null,
      Buffer.from(proof.payload),
      expectedKey,
      Buffer.from(proof.signature, "base64"),
    ),
    "Invalid evidence signature",
  );
  const record = JSON.parse(proof.payload);
  for (const [name, buffer] of Object.entries(files))
    assert.equal(hash(buffer), record[name], name + " hash mismatch");
  let prev = "";
  for (const event of record.events) {
    const { id, at, actor, event: kind, detail } = event;
    assert.equal(id, record.id);
    assert.equal(event.prev, prev);
    prev = hash(JSON.stringify([prev, id, at, actor, kind, detail]));
    assert.equal(event.hash, prev, "Broken event sequence");
  }
  assert.equal(record.events.at(-1)?.event, "Completed");
  assert.equal(record.events.at(-1)?.detail, record.final);
  return {
    id: record.id,
    sha256: record.final,
    events: record.events.length,
    chain: prev,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [key, proof, source, final, cert] = process.argv.slice(2);
  assert(
    cert,
    "Usage: node dist/scripts/verify.js trusted-key.pem proof.json source.pdf final.pdf certificate.pdf",
  );
  console.log(
    verifyPackage(
      JSON.parse(readFileSync(proof, "utf8")),
      readFileSync(key, "utf8"),
      {
        source: readFileSync(source),
        final: readFileSync(final),
        certificate: readFileSync(cert),
      },
    ),
  );
}
