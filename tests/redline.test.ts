import test from "node:test";
import assert from "node:assert/strict";
import { redline, revertChange } from "../shared/redline.js";

test("restoring a changed amount preserves a separate change and rejects stale comparisons", () => {
  const before = "Rent is £200 per month. Notice is 14 days.";
  const current = "Rent is £250 per month. Notice is 30 days.";
  const diff = redline(before, current);
  assert.deepEqual(
    diff.changes.map((c) => [c.removed, c.added]),
    [
      ["200", "250"],
      ["14", "30"],
    ],
  );
  const restored = revertChange(current, diff, 0);
  assert.equal(restored, "Rent is £200 per month. Notice is 30 days.");
  assert.throws(() => revertChange(restored, diff, 1), RangeError);
  assert.throws(() => revertChange(current, diff, 2), RangeError);
  assert.deepEqual(redline(before, current), diff);
});

test("exact whitespace, Unicode, insertions and deletions reconstruct both versions", () => {
  const texts = [
    "",
    "🍏 é\r\n",
    "Hello, 李.\n",
    "ñ \t✓👋",
    "a a b a",
    "a\n\n\n a",
    "📝\r\nA\r\n\r\nB",
  ];
  for (const previous of texts)
    for (const body of texts) {
      const diff = redline(previous, body);
      let cursor = 0,
        original = "";
      for (const [index, c] of diff.changes.entries()) {
        assert(c.start >= cursor);
        assert.equal(body.slice(c.start, c.start + c.added.length), c.added);
        original += body.slice(cursor, c.start) + c.removed;
        cursor = c.start + c.added.length;
        assert.equal(
          revertChange(body, diff, index),
          body.slice(0, c.start) + c.removed + body.slice(cursor),
        );
      }
      assert.equal(original + body.slice(cursor), previous);
    }
});
test("80k repeated content stays bounded, with isolated edits at opposite ends and an explicit block for large rewrites", () => {
  const repeated = "x ".repeat(39998);
  const old = `1 ${repeated} 2`,
    current = `3 ${repeated} 4`;
  assert.equal(redline(old, current).changes.length, 2);
  const rewrite = redline("!".repeat(80000), "?".repeat(80000));
  assert.equal(rewrite.grouped, true);
  assert.equal(rewrite.changes.length, 1);
  assert.throws(() => revertChange(rewrite.current, rewrite, 0), RangeError);
  const body = "abc " + "x".repeat(79996);
  const diff = redline("abc required end", body);
  assert.throws(() => redline("", body + "x"), RangeError);
  assert.equal(diff.changes.length, 1);
});
test("partial restore cannot exceed the draft size", () => {
  const body = "abc " + "x".repeat(79996);
  const diff = redline("New abc y", body);
  assert.throws(() => revertChange(body, diff, 0), RangeError);
});
