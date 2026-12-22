import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createPublicKey, randomBytes, createCipheriv } from "node:crypto";
import { sha, encrypt, decrypt, type DB, type Doc } from "../server/db.js";
import { proof, verificationKey, verifyFiles } from "../server/evidence.js";
import { verifyExport } from "../client/check.js";
import { verifyPackage } from "../scripts/verify.js";

const random = () => randomBytes(32).toString("hex");
const pin = (pem: string) =>
  sha(createPublicKey(pem).export({ type: "spki", format: "der" }));
function reset() {
  process.env.SECRET = random();
  delete process.env.ENCRYPTION_KEYS;
  delete process.env.EVIDENCE_SEED;
  delete process.env.EVIDENCE_PREVIOUS;
}

test("new encryption is independent of the authority key and retains an explicit read key during rotation", () => {
  reset();
  const iv = randomBytes(12);
  const legacy = createCipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.SECRET!, "hex"),
    iv,
  );
  const original = Buffer.concat([
    iv,
    legacy.update("alpha"),
    legacy.final(),
    legacy.getAuthTag(),
  ]).toString("base64");
  const old = random(),
    current = random();
  process.env.ENCRYPTION_KEYS = old;
  process.env.EVIDENCE_SEED = random();
  assert.equal(decrypt(original), "alpha");
  const before = encrypt("prior");
  process.env.ENCRYPTION_KEYS = current + "," + old;
  const after = encrypt("current");
  assert.equal(decrypt(before), "prior");
  process.env.ENCRYPTION_KEYS = current;
  assert.throws(() => decrypt(before));
  process.env.SECRET = random();
  assert.equal(decrypt(after), "current");
  assert.throws(() => decrypt(after.slice(0, -3) + "xyz"));
  process.env.ENCRYPTION_KEYS = process.env.EVIDENCE_SEED;
  assert.throws(() => encrypt("reused key"));
});

test("only pinned historical public keys survive evidence rotation, including alpha proofs", async () => {
  reset();
  const files = {
    source: Buffer.from("source"),
    final: Buffer.from("final"),
    certificate: Buffer.from("cert"),
  };
  const id = "abc",
    fingerprint = sha(files.final),
    digest = sha(files.source);
  const event = {
    id,
    at: "2030-01-02",
    actor: "Ownvero Sign",
    event: "Completed",
    detail: fingerprint,
    prev: "",
    hash: sha(
      JSON.stringify([
        "",
        id,
        "2030-01-02",
        "Ownvero Sign",
        "Completed",
        fingerprint,
      ]),
    ),
  };
  const fixture = { query: async () => ({ rows: [event] }) } as unknown as DB;
  const doc = { id, fingerprint, digest, ...files } as Doc;
  const alpha = await proof(fixture, doc, files.final, files.certificate);
  process.env.ENCRYPTION_KEYS = random();
  process.env.EVIDENCE_SEED = random();
  const first = await proof(fixture, doc, files.final, files.certificate);
  assert.notEqual(first.publicKey, alpha.publicKey);
  assert.throws(() => verifyFiles({ ...doc, proof: alpha }));
  process.env.EVIDENCE_PREVIOUS = pin(alpha.publicKey);
  verifyFiles({ ...doc, proof: alpha });
  verifyFiles({ ...doc, proof: first });
  process.env.EVIDENCE_SEED = random();
  assert.throws(() => verifyFiles({ ...doc, proof: first }));
  process.env.EVIDENCE_PREVIOUS += "," + pin(first.publicKey);
  verifyFiles({ ...doc, proof: first });
  const current = verificationKey();
  const bytes = {
    source: Uint8Array.from(files.source).buffer,
    final: Uint8Array.from(files.final).buffer,
    certificate: Uint8Array.from(files.certificate).buffer,
  };
  await assert.rejects(verifyExport(id, first, current, bytes));
  assert.equal(
    (await verifyExport(id, first, current, bytes, [pin(first.publicKey)])).pin,
    pin(first.publicKey),
  );
  process.env.SECRET = random();
  assert.equal(verificationKey(), current);
  assert.throws(() => verifyPackage(first, "sha256:" + pin(current), files));
  assert.equal(
    verifyPackage(first, "sha256:" + pin(first.publicKey), files).id,
    id,
  );
});
