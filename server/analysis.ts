import { z } from "zod";
export function lines(body: string) {
  return body
    .split(/\r?\n/)
    .map((s, i) => ({ source: s.trim(), line: i + 1 }))
    .filter((r) => r.source && !/^\[(image|page):\d+\]$|^---$/.test(r.source));
}
export function findLines(body: string, query: string) {
  const term = query.toLowerCase().trim();
  return term
    ? lines(body).filter((r) => r.source.toLowerCase().includes(term))
    : [];
}
export function compare(previous: string, current: string) {
  function difference(a: string, b: string) {
    const counts = new Map<string, number>();
    for (const { source } of lines(b))
      counts.set(source, (counts.get(source) || 0) + 1);
    return lines(a).filter(({ source }) => {
      const n = counts.get(source) || 0;
      if (n) counts.set(source, n - 1);
      return !n;
    });
  }
  return {
    added: difference(current, previous),
    removed: difference(previous, current),
  };
}

export type Passage = { source: string; line: number };
type Finding = Passage & { kind: string; value: string };
const monthNames =
  "january february march april may june july august september october november december".split(
    " ",
  );
const date = z.iso.date();

function calendarDates(source: string) {
  const dates = new Set<string>();
  for (const m of source.matchAll(
    /\b(\d{4}-\d{2}-\d{2})\b|\b(?:(\d{1,2})\s+([a-z]{3,9})|([a-z]{3,9})\s+(\d{1,2}),?)\s+(\d{4})\b/gi,
  )) {
    let iso = m[1];
    if (!iso) {
      const month = (m[3] || m[4]).toLowerCase();
      const n = monthNames.findIndex(
        (name) => name === month || name.slice(0, 3) === month,
      );
      iso = [
        m[6],
        String(n + 1).padStart(2, "0"),
        (m[2] || m[5]).padStart(2, "0"),
      ].join("-");
    }
    if (date.safeParse(iso).success) dates.add(iso);
  }
  return [...dates];
}
const duty =
  /\b(?:must|shall|required to|agrees? to|undertakes? to|(?:is|are) due|obliged to|will (?:pay|provide|submit|supply|deliver|maintain|ensure|return|notify|inspect|report))\b/i;

export function extract(body: string) {
  return lines(body).flatMap((row) => {
    const dates = calendarDates(row.source);
    const obligation = duty.test(row.source);
    if (obligation && !dates.length) dates.push("");
    return dates.map((due) => ({
      ...row,
      due,
      kind: obligation ? "Obligation" : "Date",
    }));
  });
}

const topics: [string, RegExp][] = [
  [
    "Payment",
    /\b(pay(?:able|ments?|ing|s)?|paid|invoices?|fees?|charges?|prices?)\b/i,
  ],
  ["Notice", /\b(notice|notification|notify)\b/i],
  ["Renewal", /\brenew(?:s|al|ed|ing|als)?\b/i],
  [
    "Termination",
    /\b(terminat(?:e|ed|ion|ing)|cancel(?:lation)?|expir(?:es|y|ation))\b/i,
  ],
  ["Confidentiality", /\b(confidential(?:ity)?|non[- ]disclosure)\b/i],
  ["Liability", /\b(liabilit(?:y|ies)|liable|indemnif\w*|indemnity)\b/i],
  [
    "Data protection",
    /\b(data protection|personal data|privacy|data processing)\b/i,
  ],
  [
    "Intellectual property",
    /\b(intellectual property|copyright|trademarks?|patents?)\b/i,
  ],
  ["Governing law", /\b(govern(?:ed|ing)|jurisdiction|laws? of)\b/i],
];
const flags: [string, RegExp][] = [
  [
    "Check the renewal and opt-out dates",
    /\b(?:auto(?:matically)?[- ]renew\w*|renews? automatically|evergreen)\b/i,
  ],
  [
    "Check the liability limit",
    /\b(?:(?:unlimited|uncapped) liability|liability (?:is )?(?:unlimited|uncapped)|without limit(?:ation)? of liability)\b/i,
  ],
  [
    "Check unilateral change rights",
    /\b(?:sole discretion|without (?:prior )?notice|unilaterally)\b/i,
  ],
  [
    "Check exclusivity restrictions",
    /\b(?:exclusivity|exclusive rights?|non[- ]compete)\b/i,
  ],
  ["Check incomplete wording", /{{|}}|\b(?:TBD|TBC)\b|\[insert\b/i],
];
const duration =
  "\\b\\d{1,4}[- ]+(?:(?:business|working|calendar) +)?(?:day|week|month|year|hour)s?\\b";
const notice = new RegExp(
  "(" +
    duration +
    ")(?:['’]s?)? (?:[a-z-]+ ){0,3}notic(?:e|es)\\b|\\bnotice(?: period)?(?: of| is| at least| within|:)? +(" +
    duration +
    ")",
  "gi",
);
const currency =
  "(?:\\b(?:GBP|EUR|USD|CAD|AUD|INR|JPY|CHF|KWD|NZD)\\b|[£€$₹¥])";
const number = "(?:\\d{1,3}(?:,\\d{3}){1,5}|\\d{1,18})(?:\\.\\d{1,4})?";
const amounts = new RegExp(
  currency +
    " *" +
    number +
    "(?![\\d]|[.,]\\d)|(?<![\\d.,])" +
    number +
    " *(?:" +
    currency +
    "|%)",
  "gi",
);
const periods = new RegExp(duration, "gi");

export type Rule = {
  kind: "require" | "flag";
  label: string;
  wording: string;
  alternative: string;
};
export function analyse(body: string, rules: Rule[]) {
  const rows = lines(body);
  const terms: Finding[] = [],
    risks: Finding[] = [],
    clauses: Finding[] = [];
  const found = new Set<string>();
  let truncated = false;
  const add = (list: Finding[], row: Passage, kind: string, value = "") => {
    if (
      list.some(
        (item) =>
          item.line === row.line && item.kind === kind && item.value === value,
      )
    )
      return;
    if (list.length >= 30) truncated = true;
    else list.push({ ...row, kind, value });
  };
  for (const row of rows) {
    const s = row.source;
    for (const [name, match] of flags) if (match.test(s)) add(risks, row, name);
    // A heading by itself gives no assurance that operative text exists.
    if (/^#{1,3} /.test(s)) continue;
    for (const [name, match] of topics) {
      if (match.test(s)) {
        if (!found.has(name)) add(clauses, row, name);
        found.add(name);
      }
    }
    for (const value of calendarDates(s)) add(terms, row, "Date", value);
    for (const match of s.matchAll(amounts))
      add(terms, row, match[0].endsWith("%") ? "Rate" : "Amount", match[0]);
    for (const match of s.matchAll(notice))
      add(terms, row, "Notice", match[1] || match[2]);
    for (const match of s.matchAll(periods)) {
      const before = s.slice(Math.max(0, match.index - 70), match.index);
      const after = s.slice(
        match.index + match[0].length,
        match.index + match[0].length + 50,
      );
      if (
        /\b(?:payment|payable|invoices?|pay|paid|fees?|net)\b[^.;!?]{0,30}$/i.test(
          before,
        ) &&
        !/^(?:['’]s?)? (?:[a-z-]+ ){0,3}notice\b/i.test(after)
      )
        add(terms, row, "Payment period", match[0]);
    }
  }
  const missing = topics
    .map(([name]) => name)
    .filter((name) => !found.has(name));
  const checks = rules.map((rule) => {
    const matches =
      rule.kind === "require"
        ? rows.find(
            (r) => r.source === rule.wording || r.source === rule.alternative,
          )
        : rows.find((r) =>
            r.source.toLowerCase().includes(rule.wording.toLowerCase()),
          );
    return {
      rule,
      match: matches,
      attention: rule.kind === "require" ? !matches : !!matches,
    };
  });
  return {
    terms,
    risks,
    clauses,
    missing,
    checks,
    truncated,
    count: rows.length,
  };
}

// Only quotations leave the retriever. Avoid inventing a proposition from
// a keyword match, especially from a question that reverses a condition.
const stop = new Set(
  "a about agreement an and are as at by can contract could do does document for from give have how i in is it long many may me much must my need of on or our period please required s shall should show tell term terms that the their this to us we what when where which who will with would you".split(
    " ",
  ),
);
const variants = [
  "notice notices notify notification",
  "terminate terminates termination terminated terminating",
  "pay pays payable paid payments payment paying",
  "fee fees",
  "invoice invoices invoiced",
  "deliver delivers delivery delivered",
  "renew renewal renewed renews",
  "expire expiry expiration expires",
  "confidentiality confidential",
  "liability liable liabilities",
  "cancel cancellation cancelled",
  "automatic automatically",
];
const stems = new Map(
  variants.flatMap((group) => {
    const words = group.split(" ");
    return words.map((word) => [word, words[0]] as const);
  }),
);
function words(text: string) {
  return (
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) || []
  )
    .filter((word) => !stop.has(word))
    .map((word) => stems.get(word) ?? word);
}
export function ask(body: string, query: string): Passage[] {
  const terms = new Set(words(query));
  if (!terms.size || terms.size > 20) return [];
  let total = 0;
  const df = new Map<string, number>();
  const corpus = lines(body)
    .filter((r) => !/^#{1,3} /.test(r.source))
    .map((row) => {
      const tokens = words(row.source);
      total += tokens.length;
      const tf = new Map<string, number>();
      for (const term of tokens) {
        if (!terms.has(term)) continue;
        if (!tf.has(term)) df.set(term, (df.get(term) || 0) + 1);
        tf.set(term, (tf.get(term) || 0) + 1);
      }
      return { row, tf, length: tokens.length };
    });
  if (!total) return [];
  // Okapi BM25, k1 = 1.2, b = 0.75. Require coverage before ranking.
  const n = corpus.length;
  const ranked = [];
  for (const { row, tf, length } of corpus) {
    if (tf.size < Math.ceil(terms.size * 0.75)) continue;
    let score = 0;
    for (const [key, count] of tf) {
      const idf = Math.log((n + 1) / ((df.get(key) || 0) + 0.5));
      score +=
        (idf * count * 2.2) /
        (count + 1.2 * (0.25 + (0.75 * length * n) / total));
    }
    ranked.push({ row, score });
  }
  return ranked
    .sort((a, b) => b.score - a.score || a.row.line - b.row.line)
    .slice(0, 5)
    .map((r) => r.row);
}
