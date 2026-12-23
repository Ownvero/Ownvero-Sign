// Standalone evidence checker. Its compiled file depends only on Node.js.
import { strict as assert } from "node:assert";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
interface Proof {
  payload: string;
  publicKey: string;
  signature: string;
}
const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
function authenticate(proof: Proof, expectedKey: string) {
  assert(
    proof.publicKey.startsWith("-----BEGIN PUBLIC KEY-----") &&
      proof.publicKey.length <= 128,
    "Invalid public key",
  );
  const key = createPublicKey(proof.publicKey);
  assert.equal(key.asymmetricKeyType, "ed25519");
  assert.equal(
    key.export({ type: "spki", format: "pem" }).toString(),
    proof.publicKey,
  );
  const pin = "sha256:" + hash(key.export({ type: "spki", format: "der" }));
  assert(
    expectedKey === pin || proof.publicKey.trim() === expectedKey.trim(),
    "Unrecognised installation key",
  );
  assert(
    verify(
      null,
      Buffer.from(proof.payload),
      key,
      Buffer.from(proof.signature, "base64"),
    ),
    "Invalid evidence signature",
  );
  return { pin, record: JSON.parse(proof.payload) };
}
export function verifyReceipt(
  proof: Proof,
  expectedKey: string,
  final?: Buffer,
) {
  const { pin, record } = authenticate(proof, expectedKey);
  assert.equal(record.type, "Ownvero-Sign/decision/v1");
  if (final)
    assert.equal(
      hash(final),
      record.final,
      "Signed PDF does not match receipt",
    );
  return {
    pin,
    id: record.id,
    role: record.role,
    at: record.at,
    source: record.source,
    final: record.final,
  };
}
export function verifyPackage(
  proof: Proof,
  expectedKey: string,
  files: Record<"source" | "final" | "certificate", Buffer>,
) {
  const { pin, record } = authenticate(proof, expectedKey);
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
    pin,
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
  if (key === "--receipt") {
    assert(
      proof && source,
      "Usage: node dist/scripts/verify.js --receipt trusted-key.pem|sha256:HEX receipt.json [final.pdf]",
    );
    console.log(
      verifyReceipt(
        JSON.parse(readFileSync(source, "utf8")),
        proof.startsWith("sha256:") ? proof : readFileSync(proof, "utf8"),
        final ? readFileSync(final) : undefined,
      ),
    );
    process.exit(0);
  }
  assert(
    cert,
    "Usage: node dist/scripts/verify.js trusted-key.pem|sha256:HEX proof.json source.pdf final.pdf certificate.pdf",
  );
  console.log(
    verifyPackage(
      JSON.parse(readFileSync(proof, "utf8")),
      key.startsWith("sha256:") ? key : readFileSync(key, "utf8"),
      {
        source: readFileSync(source),
        final: readFileSync(final),
        certificate: readFileSync(cert),
      },
    ),
  );
}
