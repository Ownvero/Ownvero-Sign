import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
} from "node:crypto";

const hex = (s: string) => /^[a-f0-9]{64}$/i.test(s);
export const fingerprint = (value: Buffer) =>
  createHash("sha256").update(value).digest("hex");
const split = (value?: string) => (value ? value.toLowerCase().split(",") : []);

// Alpha installations can still open their existing records on loopback. Never
// silently substitute SECRET for a missing member of a configured key set.
export function applicationKeys() {
  const authority = (process.env.SECRET || "").toLowerCase();
  const writes = split(process.env.ENCRYPTION_KEYS);
  const seed = (process.env.EVIDENCE_SEED || "").toLowerCase();
  const previous = split(process.env.EVIDENCE_PREVIOUS);
  const independent = Boolean(writes.length || seed || previous.length);
  const values = [authority, ...writes, ...(seed ? [seed] : [])];
  if (
    (independent && (!seed || !writes.length)) ||
    !values.every(hex) ||
    !previous.every(hex) ||
    new Set(values).size !== values.length ||
    new Set(previous).size !== previous.length
  )
    throw Error(
      "Use distinct 32-byte hex keys and valid SHA-256 evidence pins. See docs/KEYS.md.",
    );
  return {
    authority: Buffer.from(authority, "hex"),
    encryption: writes.map((s) => Buffer.from(s, "hex")),
    evidence: seed ? Buffer.from(seed, "hex") : undefined,
    previous,
  };
}

export function signingKey() {
  const { authority, evidence, previous } = applicationKeys();
  const seed =
    evidence ??
    createHmac("sha256", authority).update("ownvero-sign-evidence-v1").digest();
  const key = createPrivateKey({
    format: "der",
    type: "pkcs8",
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      seed,
    ]),
  });
  const pub = createPublicKey(key);
  const publicKey = pub.export({ format: "pem", type: "spki" }).toString();
  const pin = fingerprint(pub.export({ format: "der", type: "spki" }));
  return { key, publicKey, pin, previous };
}

export function trustedKey(publicKey: string) {
  const installed = signingKey();
  if (installed.publicKey === publicKey) return true;
  if (
    !installed.previous.length ||
    typeof publicKey !== "string" ||
    publicKey.length > 128
  )
    return false;
  try {
    const parsed = createPublicKey(publicKey);
    return (
      parsed.asymmetricKeyType === "ed25519" &&
      parsed.export({ format: "pem", type: "spki" }).toString() === publicKey &&
      installed.previous.includes(
        fingerprint(parsed.export({ format: "der", type: "spki" })),
      )
    );
  } catch {
    return false;
  }
}
