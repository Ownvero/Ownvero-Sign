// Operator tool. Only Node built-ins, no application or runtime secrets required.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const version = "Ownvero-Sign/backup/1";
const chunkSize = 1024 * 1024;
const files = ["database.dump", "manifest.tsv", "SHA256SUMS"];
const digest = () => createHash("sha256");
const hash = (value) => digest().update(value).digest("hex");
const exclusive = { flag: "wx", mode: 0o600, flush: true };
function requireValid(condition) {
  if (!condition) throw Error("Invalid key, backup, signature or snapshot");
}

function readFile(path, fn, secret = false) {
  const input = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const meta = fstatSync(input);
    requireValid(
      meta.isFile() && Number.isSafeInteger(meta.size) && meta.size > 0,
    );
    if (secret)
      requireValid(
        meta.uid === process.getuid() &&
          (meta.mode & 0o077) === 0 &&
          meta.nlink === 1,
      );
    return fn(input, meta.size);
  } finally {
    closeSync(input);
  }
}
function read(input, length) {
  const buf = Buffer.alloc(length);
  for (let i = 0; i < length;) {
    const count = readSync(input, buf, i, length - i);
    requireValid(count);
    i += count;
  }
  return buf;
}
function small(path, secret = false) {
  return readFile(
    path,
    (input, n) => {
      requireValid(n <= 8192);
      return read(input, n);
    },
    secret,
  );
}
function backupKey(path) {
  const bytes = small(path, true);
  requireValid(bytes.length === 32);
  return bytes;
}

export function generateKeys(directory) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  mkdirSync(directory, { mode: 0o700 });
  writeFileSync(join(directory, "backup.key"), randomBytes(32), exclusive);
  writeFileSync(
    join(directory, "signing.key"),
    privateKey.export({ format: "der", type: "pkcs8" }),
    exclusive,
  );
  writeFileSync(
    join(directory, "signer.pem"),
    publicKey.export({ format: "pem", type: "spki" }),
    exclusive,
  );
  return hash(publicKey.export({ format: "der", type: "spki" }));
}

// New random salt per archive, distinct subkey per filename, monotonic
// nonce per frame. Bound memory and the input size of each GCM invocation.
function transform(source, destination, key, salt, name, expected) {
  const opening = Boolean(expected);
  const subkey = hkdfSync("sha256", key, salt, `${version}/${name}`, 32);
  const ciphertext = digest(),
    plaintext = digest();
  return readFile(
    join(source, opening ? `${name}.sealed` : name),
    (input, bytes) => {
      const length = opening ? expected.length : bytes;
      requireValid(Number.isSafeInteger(length) && length > 0);
      const count = Math.ceil(length / chunkSize);
      requireValid(
        count < 2 ** 32 && bytes === length + (opening ? count * 16 : 0),
      );
      const output = openSync(
        join(destination, opening ? name : `${name}.sealed`),
        "wx",
        0o600,
      );
      try {
        for (let frame = 0; frame < count; frame++) {
          const nonce = Buffer.alloc(12);
          nonce.writeUInt32BE(frame, 8);
          const n = Math.min(length - frame * chunkSize, chunkSize);
          const block = read(input, n);
          const cipher = opening
            ? createDecipheriv("aes-256-gcm", subkey, nonce)
            : createCipheriv("aes-256-gcm", subkey, nonce);
          cipher.setAAD(
            Buffer.from(JSON.stringify([version, name, length, frame])),
          );
          if (opening) {
            const tag = read(input, 16);
            cipher.setAuthTag(tag);
            ciphertext.update(block).update(tag);
          } else plaintext.update(block);
          const transformed = Buffer.concat([
            cipher.update(block),
            cipher.final(),
          ]);
          writeFileSync(output, transformed);
          if (!opening) {
            const tag = cipher.getAuthTag();
            ciphertext.update(transformed).update(tag);
            writeFileSync(output, tag);
          } else plaintext.update(transformed);
        }
        requireValid(fstatSync(input).size === bytes);
        fsyncSync(output);
      } finally {
        closeSync(output);
      }
      const sha256 = ciphertext.digest("hex");
      if (opening) requireValid(sha256 === expected.sha256);
      return { length, sha256, clear: plaintext.digest("hex") };
    },
  );
}

function checkInventory(items) {
  const expected = files
    .slice(0, 2)
    .map((name, i) => `${items[i].clear}  ${name}\n`)
    .join("");
  requireValid(hash(expected) === items[2].clear);
}

export function seal(source, keys, destination) {
  const key = backupKey(join(keys, "backup.key"));
  const privateKey = createPrivateKey({
    key: small(join(keys, "signing.key"), true),
    type: "pkcs8",
    format: "der",
  });
  requireValid(privateKey.asymmetricKeyType === "ed25519");
  const pub = createPublicKey(privateKey).export({
    format: "der",
    type: "spki",
  });
  const salt = randomBytes(32);
  mkdirSync(destination, { mode: 0o700 });
  const items = files.map((name) =>
    transform(source, destination, key, salt, name),
  );
  checkInventory(items);
  // The last file acts as the commit marker. No cleartext hashes or SQL in the receipt.
  const payload = JSON.stringify({
    version,
    created: new Date().toISOString(),
    salt: salt.toString("hex"),
    files: items.map(({ length, sha256 }) => ({ length, sha256 })),
  });
  const receipt = JSON.stringify({
    payload,
    publicKey: pub.toString("base64"),
    signature: sign(null, Buffer.from(payload), privateKey).toString("base64"),
  });
  writeFileSync(join(destination, "receipt.json"), receipt, exclusive);
  return { snapshot: hash(receipt), signer: hash(pub) };
}

export function unseal(source, keyfile, signer, snapshot, destination) {
  const bytes = small(join(source, "receipt.json"));
  requireValid(hash(bytes) === snapshot);
  const { payload, publicKey, signature } = JSON.parse(bytes.toString("utf8"));
  const der = Buffer.from(publicKey, "base64");
  requireValid(hash(der) === signer && typeof payload === "string");
  const pub = createPublicKey({ key: der, format: "der", type: "spki" });
  requireValid(
    pub.asymmetricKeyType === "ed25519" &&
      verify(null, Buffer.from(payload), pub, Buffer.from(signature, "base64")),
  );
  const meta = JSON.parse(payload);
  requireValid(
    meta.version === version &&
      /^[a-f0-9]{64}$/.test(meta.salt) &&
      Array.isArray(meta.files) &&
      meta.files.length === files.length &&
      meta.files.every(Boolean),
  );
  const key = backupKey(keyfile);
  mkdirSync(destination, { mode: 0o700 });
  try {
    const items = files.map((name, i) =>
      transform(
        source,
        destination,
        key,
        Buffer.from(meta.salt, "hex"),
        name,
        meta.files[i],
      ),
    );
    checkInventory(items);
  } catch (error) {
    rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}

function run(script, ...args) {
  // Pass only PostgreSQL connection settings and the normal tools path.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(?:PG[A-Z0-9_]+|PATH|HOME|TMPDIR|LANG|LC_ALL|LD_LIBRARY_PATH)$/.test(
        name,
      ),
    ),
  );
  execFileSync("sh", [join(import.meta.dirname, script), ...args], {
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
}
function main([action, ...args]) {
  process.umask(0o077);
  if (action === "generate" && args.length === 1)
    return { signer: generateKeys(args[0]) };
  if (action === "seal" && args.length === 3) return seal(...args);
  if (action === "unseal" && args.length === 5) {
    unseal(...args);
    return "Backup authenticated and decrypted. Protect all plaintext files.";
  }
  const dir = mkdtempSync(join(tmpdir(), "ownvero-sign-private-"));
  const staging = join(dir, "snapshot");
  try {
    if (action === "backup" && args.length === 2) {
      run("backup.sh", staging);
      return seal(staging, args[0], args[1]);
    }
    if (action === "restore" && args.length === 5) {
      requireValid(args[4] === process.env.PGDATABASE);
      unseal(resolve(args[0]), args[1], args[2], args[3], staging);
      run("restore.sh", staging, args[4]);
      return "Authenticated backup and reconciled all public tables.";
    }
    throw Error("Expected generate, backup, restore, seal or unseal");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2))));
  } catch {
    console.error(
      "Backup operation failed. Keep the target offline. Check paths, private keys, fingerprint, snapshot and PostgreSQL settings in docs/BACKUP.md.",
    );
    process.exitCode = 1;
  }
}
