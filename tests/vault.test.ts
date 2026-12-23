import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("independent backup pin and snapshot authenticate every encrypted chunk before restore", async (t) => {
  const { generateKeys, seal, unseal } = await import(
    new URL("../scripts/vault.mjs", import.meta.url).href
  );
  const root = mkdtempSync(join(tmpdir(), "ownvero-sign-vault-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = join(root, "first"),
    second = join(root, "second");
  const pin = generateKeys(first),
    wrongPin = generateKeys(second);
  assert.notEqual(pin, wrongPin);
  assert.throws(() => generateKeys(first));
  const source = join(root, "snapshot"),
    destination = join(root, "sealed");
  mkdirSync(source);
  const marker = "private test agreement";
  const plain = Buffer.concat([
    Buffer.from(marker),
    randomBytes(2 * 1024 * 1024 + 1),
  ]);
  const manifest = Buffer.from("members\t123\t0123456789\n");
  const checksum = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const hashes =
    checksum(plain) +
    "  database.dump\n" +
    checksum(manifest) +
    "  manifest.tsv\n";
  writeFileSync(join(source, "database.dump"), plain);
  writeFileSync(join(source, "manifest.tsv"), manifest);
  writeFileSync(join(source, "SHA256SUMS"), hashes);
  const { snapshot, signer } = seal(source, first, destination);
  assert.equal(signer, pin);
  assert.throws(() => seal(source, first, destination));
  assert(
    !readFileSync(join(destination, "database.dump.sealed")).includes(marker),
  );
  const key = join(first, "backup.key");
  const restore = (path: string, keyfile = key, trust = pin, id = snapshot) =>
    unseal(destination, keyfile, trust, id, join(root, path));
  restore("restored");
  for (const name of ["database.dump", "manifest.tsv", "SHA256SUMS"]) {
    assert(
      readFileSync(join(root, "restored", name)).equals(
        readFileSync(join(source, name)),
      ),
    );
  }
  assert.throws(() => restore("restored"));
  assert.throws(() => restore("untrusted", key, wrongPin));
  assert.throws(() => restore("stale", key, pin, "0".repeat(64)));
  assert.throws(() => restore("wrong-key", join(second, "backup.key")));
  chmodSync(key, 0o644);
  assert.throws(() => restore("unsafe-key"));
  chmodSync(key, 0o600);
  for (const name of [
    "database.dump.sealed",
    "manifest.tsv.sealed",
    "SHA256SUMS.sealed",
    "receipt.json",
  ]) {
    const path = join(destination, name),
      original = readFileSync(path),
      edited = Buffer.from(original);
    edited[Math.floor(edited.length / 2)] ^= 1;
    writeFileSync(path, edited);
    assert.throws(() => restore(`edited-${name}`));
    writeFileSync(path, original.subarray(0, -1));
    assert.throws(() => restore(`short-${name}`));
    writeFileSync(path, original);
  }
  const metadata = join(destination, "receipt.json");
  const forged = JSON.parse(readFileSync(metadata, "utf8"));
  forged.signature = randomBytes(64).toString("base64");
  const replaced = Buffer.from(JSON.stringify(forged));
  writeFileSync(metadata, replaced);
  assert.throws(() => restore("forged", key, pin, checksum(replaced)));
  writeFileSync(join(source, "manifest.tsv"), "changed");
  assert.throws(() => seal(source, first, join(root, "incorrect")));
});
