import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  statSync,
  readFileSync,
  chmodSync,
  symlinkSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const loadLauncher = () =>
  import(new URL("../scripts/start-local.mjs", import.meta.url).href);

test("the launcher creates one private installation, keeps existing keys and refuses unsafe or missing files", async (t) => {
  const { installation } = await loadLauncher();
  const root = mkdtempSync(join(tmpdir(), "ownvero-sign-launcher-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "local"),
    config = join(dir, "installation.json");
  const first = installation(dir);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.deepEqual(installation(dir), first);
  assert.equal(first.version, 2);
  assert.equal(
    new Set([
      first.secret,
      first.admin,
      first.password,
      first.encryption,
      first.evidence,
    ]).size,
    5,
  );
  assert(
    [
      first.secret,
      first.admin,
      first.password,
      first.encryption,
      first.evidence,
    ].every((s) => /^[a-f0-9]{64}$/.test(s)),
  );
  const original = readFileSync(config);
  const previous = {
    version: 1,
    secret: first.secret,
    admin: first.admin,
    password: first.password,
  };
  writeFileSync(config, JSON.stringify(previous));
  assert.deepEqual(installation(dir), previous);
  writeFileSync(config, JSON.stringify({ ...first, evidence: first.secret }));
  assert.throws(() => installation(dir));
  writeFileSync(config, original);
  chmodSync(config, 0o644);
  assert.throws(() => installation(dir));
  assert(readFileSync(config).equals(original));
  chmodSync(config, 0o600);
  const link = join(root, "link");
  symlinkSync(dir, link);
  assert.throws(() => installation(link));
  const other = join(root, "other");
  mkdirSync(other, { mode: 0o700 });
  writeFileSync(join(other, "my-files"), "present");
  assert.throws(() => installation(other));
  assert.equal(readFileSync(join(other, "my-files"), "utf8"), "present");
  rmSync(config);
  assert.throws(() => installation(dir));
});
test("only loopback port numbers can be selected, with no shell or database overrides", async () => {
  const { options } = await loadLauncher();
  assert.deepEqual(options(["--port", "4382", "--database-port", "56624"]), {
    port: 4382,
    databasePort: 56624,
  });
  for (const args of [
    ["--port", "0"],
    ["--database-port", "-1"],
    ["--port", "70000"],
    ["--port", "12.3"],
    ["--host", "0.0.0.0"],
    ["--database-url", "unused"],
    ["--port", "12345", "--database-port", "12345"],
  ])
    assert.throws(() => options(args));
});
test("setup code is never added to redirected output or shown for a configured workspace", async () => {
  const { onboarding } = await loadLauncher();
  const token = "test-placeholder-only";
  assert(!onboarding(true, false, token).includes(token));
  assert(!onboarding(false, true, token).includes(token));
  assert(!onboarding(false, false, token).includes(token));
  assert(onboarding(true, true, token).includes(token));
});
