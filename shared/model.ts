import { z } from "zod";
export const partySchema = z.strictObject({
  name: z.string().trim().max(90),
  email: z.string().trim().toLowerCase().max(200),
  role: z.enum(["approver", "signer", "witness", "copy"]),
  order: z.number().int().min(1).max(30),
  otp: z.boolean(),
});
export type Party = z.infer<typeof partySchema>;
export function stage(people: Party[], done: number[]) {
  const pending = people
    .map((_, i) => i)
    .filter((i) => people[i].role !== "copy" && !done.includes(i));
  const reviewers = pending.filter((i) => people[i].role === "approver");
  const group = reviewers.length ? reviewers : pending;
  const first = Math.min(...group.map((i) => people[i].order));
  return group.filter((i) => people[i].order === first);
}
export const consent =
  "I have reviewed this document and agree to use electronic records. I intend my signature or approval to be binding and confirm that I am the named recipient.";
export const types = [
  "signature",
  "initials",
  "text",
  "date",
  "number",
  "checkbox",
  "dropdown",
  "radio",
  "attachment",
] as const;
const unit = z.number().min(0).max(1);
const fieldSchema = z
  .strictObject({
    type: z.enum(types),
    page: z.int().min(1).max(200),
    x: unit,
    y: unit,
    w: unit.min(0.02),
    h: unit.min(0.01),
    party: z.int().min(0),
    label: z.string().max(60),
    required: z.boolean(),
    options: z.string().max(400),
    when: z.int().min(-1),
  })
  .refine((f) => f.x + f.w <= 1.000001 && f.y + f.h <= 1.000001);
export type Field = z.infer<typeof fieldSchema>;
export const currencies = [
  "GBP",
  "EUR",
  "USD",
  "CAD",
  "AUD",
  "INR",
  "CHF",
  "NZD",
  "JPY",
  "KWD",
] as const;
type Currency = (typeof currencies)[number];
export function precision(currency: string) {
  return currency === "JPY" ? 0 : currency === "KWD" ? 3 : 2;
}
const money = z.string().regex(/^\d{1,10}(\.\d{1,3})?$/);
export function validAmount(value: string, currency: string) {
  return (
    money.safeParse(value).success &&
    (value.split(".")[1]?.length ?? 0) <= precision(currency)
  );
}
export const termsSchema = z
  .strictObject({
    department: z.string().trim().max(80).optional(),
    risk: z.enum(["", "Low", "Medium", "High"]).optional(),
    counterparty: z.string().max(140),
    kind: z.string().max(80),
    value: money.or(z.literal("")),
    currency: z.enum(currencies),
    effective: z.iso.date().or(z.literal("")),
    end: z.iso.date().or(z.literal("")),
    notice: z.int().min(0).max(3650),
    metadata: z.string().max(3000),
  })
  .refine((t) => !t.value || validAmount(t.value, t.currency), {
    path: ["value"],
    message: "Check the precision of the agreement value for this currency.",
  });
export const emptyTerms: Terms = {
  counterparty: "",
  kind: "",
  value: "",
  currency: "GBP",
  effective: "",
  end: "",
  notice: 30,
  metadata: "",
};
export type Terms = z.infer<typeof termsSchema>;
export const lineSchema = z.strictObject({
  name: z.string().max(120),
  price: money,
  quantity: z.int().min(1).max(100000),
  discount: z.int().min(0).max(100),
  tax: z.int().min(0).max(100),
  period: z.enum(["Once", "Monthly", "Annually"]),
  included: z.boolean(),
});
export type Line = z.infer<typeof lineSchema>;
export const assurances = ["handoff", "access", "email", "member"] as const;
export type Assurance = (typeof assurances)[number];
export const assuranceLabels: Record<Assurance, string> = {
  handoff: "Manual sharing allowed",
  access: "Separate access code for everyone",
  email: "Private email delivery and email code",
  member: "Private email delivery and member authenticator",
};
export const draftSchema = z
  .strictObject({
    assurance: z.enum(assurances).optional(),
    deliverAt: z.iso.datetime().optional(),
    theme: z.enum(["Classic", "Maritime", "Graphite"]).optional(),
    title: z.string().trim().min(1).max(140),
    body: z.string().max(80000).default(""),
    header: z.string().max(120).default(""),
    footer: z.string().max(120).default(""),
    imageDescriptions: z
      .record(z.string().regex(/^(?:[0-9]|[1-5][0-9])$/), z.string().max(1200))
      .optional(),
    pageSizes: z
      .record(
        z.string().regex(/^(?:[0-9]|[1-5][0-9])$/),
        z.strictObject({
          width: z.number().min(150).max(2400),
          height: z.number().min(150).max(2400),
        }),
      )
      .optional(),
    images: z
      .array(
        z
          .string()
          .max(6000000)
          .regex(/^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/]+=*$/),
      )
      .max(60)
      .default([]),
    parties: z.array(partySchema).max(30).default([]),
    fields: z.array(fieldSchema).max(100).default([]),
    variables: z
      .record(z.string().regex(/^[a-zA-Z]\w{0,39}$/), z.string().max(200))
      .default({}),
    lines: z.array(lineSchema).max(60).default([]),
    terms: termsSchema.default(emptyTerms),
    days: z.int().min(1).max(365).default(30),
    remind: z.int().min(0).max(90).default(0),
    note: z.string().max(600).default(""),
  })
  .refine((d) => d.lines.every((l) => validAmount(l.price, d.terms.currency)), {
    path: ["lines"],
    message: "Check each price against the currency precision.",
  });
export type Draft = z.infer<typeof draftSchema>;
export const privateDelivery = (draft: Draft) =>
  draft.assurance === "email" || draft.assurance === "member";
export const emailChallenge = (draft: Draft, p: Party) =>
  draft.assurance === "email" || p.otp;

// Historical name retained for API callers. The result is in the currency's minor unit.
export function cents(value: string, currency: Currency = "GBP") {
  if (value === "") return 0n;
  if (!validAmount(value, currency))
    throw new RangeError("Invalid amount for " + currency);
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(precision(currency), "0"));
}
export function amount(n: bigint, currency: Currency = "GBP"): string {
  if (n < 0n) return "-" + amount(-n, currency);
  const places = precision(currency);
  if (!places) return String(n);
  const digits = String(n).padStart(places + 1, "0");
  return digits.slice(0, -places) + "." + digits.slice(-places);
}
export function totals(d: Pick<Draft, "terms" | "lines">) {
  const sum = (period: Line["period"]) =>
    d.lines
      .filter((l) => l.period === period)
      .reduce((n, l) => n + price(l, d.terms.currency), 0n);
  const once = sum("Once"),
    monthly = sum("Monthly"),
    annually = sum("Annually"),
    annualRecurring = monthly * 12n + annually;
  return {
    once,
    monthly,
    annually,
    annualRecurring,
    firstYear: once + annualRecurring,
  };
}
export function price(item: Line, currency: Currency = "GBP") {
  if (!item.included) return 0n;
  const net =
    (cents(item.price, currency) *
      BigInt(item.quantity) *
      BigInt(100 - item.discount) +
      50n) /
    100n;
  return net + (net * BigInt(item.tax) + 50n) / 100n;
}
export function compile(d: Draft) {
  const vars = d.variables;
  const substitute = (s: string) =>
    s
      .replace(/{{#(\w+)}}([\s\S]*?){{\/\1}}/g, (_, key, content) =>
        Object.hasOwn(vars, key) && vars[key] ? content : "",
      )
      .replace(/{{(\w+)}}/g, (m, k) =>
        Object.hasOwn(vars, k) && vars[k] ? vars[k] : m,
      );
  let body = substitute(d.body);
  for (const period of ["Once", "Monthly", "Annually"]) {
    const items = d.lines.filter((l) => l.period === period && l.included);
    if (!items.length) continue;
    body +=
      "\n\n## " +
      period +
      " (" +
      d.terms.currency +
      ")\n| Item | Qty | Rate | Disc. | Tax | Total |\n";
    for (const l of items)
      body +=
        "| " +
        [
          l.name,
          l.quantity,
          l.price,
          l.discount + "%",
          l.tax + "%",
          amount(price(l, d.terms.currency), d.terms.currency),
        ].join(" | ") +
        " |\n";
    body +=
      "**Total " +
      d.terms.currency +
      " " +
      amount(
        items.reduce((a, l) => a + price(l, d.terms.currency), 0n),
        d.terms.currency,
      ) +
      "**\n";
  }
  return {
    ...d,
    title: substitute(d.title),
    body,
    header: substitute(d.header),
    footer: substitute(d.footer),
  };
}
export type DraftIssue = {
  tab: "Write" | "Recipients" | "Fields" | "Terms" | "Pricing";
  block: boolean;
  message: string;
};
export function blockers(
  d: Draft,
  pages: number,
  smtp: boolean,
  codes: string[] = [],
  internalReview = false,
) {
  const problems: DraftIssue[] = [];
  const block = (tab: DraftIssue["tab"], message: string) => {
    if (!problems.some((v) => v.message === message))
      problems.push({ tab, block: true, message });
  };
  const c = compile(d);
  if (!c.title.trim() || !c.body.trim())
    block("Write", "Add a title and document content.");
  const vars = Array.from(
    new Set(
      Array.from(
        [c.title, c.body, c.header, c.footer].join(" ").matchAll(/{{(\w+)}}/g),
        (v) => v[1],
      ),
    ),
  );
  if (vars.length)
    block(
      "Write",
      "Fill in " +
        vars.slice(0, 6).join(", ") +
        (vars.length > 6 ? " and " + (vars.length - 6) + " more" : "") +
        ".",
    );
  else if ([c.title, c.body, c.header, c.footer].some((s) => /{{|}}/.test(s)))
    block("Write", "Check the variable and conditional clause brackets.");
  if (!d.parties.some((p) => p.role === "signer"))
    block("Recipients", "Add a signer.");
  if (privateDelivery(d) && !smtp)
    block("Recipients", "Connect a mailbox for private delivery.");
  if (d.deliverAt) {
    if (!privateDelivery(d))
      block(
        "Recipients",
        "Scheduled delivery needs private email or member authentication.",
      );
    const delay = Date.parse(d.deliverAt) - Date.now();
    if (!Number.isFinite(delay) || delay <= 0 || delay > 365 * 86400000)
      block("Recipients", "Set delivery in the next 365 days.");
  }
  const seen = new Set<string>();
  for (const [i, p] of d.parties.entries()) {
    const email = p.email.trim().toLowerCase();
    if (!p.name.trim() || !z.email().safeParse(email).success)
      block(
        "Recipients",
        "Complete recipient " + (i + 1) + "’s name and email.",
      );
    if (email && seen.has(email))
      block("Recipients", "Use a different email for each recipient.");
    seen.add(email);
    if (
      !internalReview &&
      d.assurance === "access" &&
      p.role !== "copy" &&
      !codes[i]
    )
      block(
        "Recipients",
        "Give each reviewer, witness and signer a separate access code.",
      );
    if ((p.otp || p.role === "copy") && !smtp)
      block(
        "Recipients",
        "Connect a mailbox for copy recipients or email codes.",
      );
    if (
      p.role !== "copy" &&
      codes[i] &&
      (codes[i].trim().length < 6 ||
        codes[i].length > 64 ||
        codes[i].trim() !== codes[i])
    )
      block(
        "Recipients",
        "Use 6–64 characters without leading or trailing spaces for access codes.",
      );
  }
  for (const [i, f] of d.fields.entries()) {
    if (
      f.page > pages ||
      !["signer", "witness"].includes(d.parties[f.party]?.role)
    )
      block(
        "Fields",
        "Assign field " +
          (i + 1) +
          " to a signer or witness on an existing page.",
      );
    if (
      f.when !== -1 &&
      (f.when >= i ||
        d.fields[f.when]?.type !== "checkbox" ||
        d.fields[f.when].party !== f.party)
    )
      block("Fields", "Use an earlier checkbox for the same recipient.");
    if (
      ["dropdown", "radio"].includes(f.type) &&
      f.options.split(",").some((o) => !o.trim())
    )
      block("Fields", "Add non-empty field choices.");
    if (
      d.fields
        .slice(0, i)
        .some(
          (a) =>
            a.page === f.page &&
            Math.min(a.x + a.w, f.x + f.w) - Math.max(a.x, f.x) > 1e-6 &&
            Math.min(a.y + a.h, f.y + f.h) - Math.max(a.y, f.y) > 1e-6,
        )
    )
      block(
        "Fields",
        "Fields overlap on page " + f.page + ". Move them apart.",
      );
  }
  if (d.terms.end && d.terms.effective > d.terms.end)
    block("Terms", "The end date is before the effective date.");
  return problems;
}
export function validateReady(
  d: Draft,
  pages: number,
  smtp: boolean,
  codes: string[] = [],
) {
  const [first] = blockers(d, pages, smtp, codes);
  if (first) throw new RangeError(first.message);
}
export type Status =
  | "Draft"
  | "Scheduled"
  | "In review"
  | "Approved"
  | "In progress"
  | "Completed"
  | "Declined"
  | "Voided"
  | "Expired";
export type Summary = {
  created?: string;
  archived?: string | null;
  eraseAt: string | null;
  id: string;
  title: string;
  status: Status;
  updated: string;
  revision: number;
  owner: string;
  terms: Terms;
  parent: string | null;
  waiting: string[];
  completed: string | null;
  sent: string | null;
  expires: string | null;
  hold: boolean;
};
export type User = {
  suspended?: boolean;
  name: string;
  email: string;
  org: string;
  workspace: string;
  role: "owner" | "editor" | "viewer";
  id: string;
  mfa: boolean;
};
export type Entry = {
  at: string;
  actor: string;
  event: string;
  detail: string;
  hash: string;
  id: string;
  title: string;
};
export type Task = {
  interval?: number;
  escalate?: string[];
  id: string;
  title: string;
  due: string;
  assigned: string;
  done: boolean;
  doc: string;
};
export type Asset = {
  id: string;
  kind: "clause" | "template" | "contact" | "view";
  name: string;
  data: string;
};
export type Dashboard = {
  user: User;
  documents: Summary[];
  events: Entry[];
  tasks: Task[];
  assets: Asset[];
  smtp: boolean;
  signingPolicies: Assurance[];
  members: User[];
  memberEvents: {
    seq: string;
    at: string;
    actor: string;
    subject: string;
    access: string;
  }[];
};
export type RecordView = Summary & {
  attachments: { index: number; label: string }[];
  delegation?: { id: string; name: string; email: string };
  legacy: boolean;
  formUrl?: string;
  draft: Draft;
  events: Entry[];
  versions: { at: string; revision: number; label?: string }[];
  digest: string;
  fingerprint: string;
  sealed: boolean;
  links: { index: number; url: string }[];
  deliveries: { email: string; state: string; kind: string }[];
};
