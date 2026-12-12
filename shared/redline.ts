export type TextChange = { start: number; removed: string; added: string };
export type Comparison = {
  current: string;
  changes: TextChange[];
  grouped: boolean;
};

// Bounded Myers search on words, punctuation and whitespace. Save a frontier
// per edit depth, not a matrix of the two document lengths.
const limit = 256;
function edits(a: string[], b: string[]) {
  if (Math.abs(a.length - b.length) > limit) return;
  const mid = limit + 1;
  const frontier = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  const down = (v: Int32Array, k: number, d: number) =>
    k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]);
  for (let depth = 0; depth <= limit; depth++) {
    trace.push(frontier.slice());
    for (let k = -depth; k <= depth; k += 2) {
      let x = down(frontier, k, depth)
        ? frontier[mid + k + 1]
        : frontier[mid + k - 1] + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++;
        y++;
      }
      frontier[mid + k] = x;
      if (x === a.length && y === b.length) {
        const operations: { i: number; j: number; insert: boolean }[] = [];
        for (let d = depth; d > 0; d--) {
          const diagonal = x - y;
          const insert = down(trace[d], diagonal, d);
          const previous = diagonal + (insert ? 1 : -1);
          x = trace[d][mid + previous];
          y = x - previous;
          operations.push({ i: x, j: y, insert });
        }
        return operations.reverse();
      }
    }
  }
}

const tokens = (s: string) =>
  s.match(/[\p{L}\p{M}\p{N}_]+|[^\S\r\n]+|\r\n|./gsu) ?? [];
export function redline(before: string, current: string): Comparison {
  if (before.length > 80000 || current.length > 80000)
    throw new RangeError("Document text exceeds 80,000 characters.");
  const changes: TextChange[] = [];
  if (before === current) return { current, changes, grouped: false };
  const a = tokens(before),
    b = tokens(current);
  let prefix = 0,
    start = 0;
  while (prefix < a.length && a[prefix] === b[prefix])
    start += a[prefix++].length;
  while (a.length > prefix && b.length > prefix && a.at(-1) === b.at(-1)) {
    a.pop();
    b.pop();
  }
  const left = a.slice(prefix),
    right = b.slice(prefix);
  const ops = edits(left, right);
  if (!ops) {
    return {
      current,
      grouped: left.length > 0 && right.length > 0,
      changes: [{ start, removed: left.join(""), added: right.join("") }],
    };
  }
  let cursor = 0;
  for (const { i, j, insert } of ops) {
    while (cursor < j) start += right[cursor++].length;
    let change = changes.at(-1);
    if (!change || change.start + change.added.length !== start) {
      change = { start, removed: "", added: "" };
      changes.push(change);
    }
    if (insert) change.added += right[j];
    else change.removed += left[i];
  }
  return { current, changes, grouped: false };
}

export function revertChange(body: string, diff: Comparison, index: number) {
  if (diff.grouped)
    throw new RangeError("Review the full rewrite before restoring.");
  const change = diff.changes[index];
  if (
    body !== diff.current ||
    !change ||
    !body.startsWith(change.added, change.start)
  )
    throw new RangeError("The draft changed. Review the comparison again.");
  const next =
    body.slice(0, change.start) +
    change.removed +
    body.slice(change.start + change.added.length);
  if (next.length > 80000)
    throw new RangeError("This change would exceed 80,000 characters.");
  return next;
}
