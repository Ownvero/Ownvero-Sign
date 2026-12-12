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
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
export const termsSchema = z.strictObject({
  counterparty: z.string().max(140),
  kind: z.string().max(80),
  value: money.or(z.literal("")),
  currency: z.enum(["GBP", "EUR", "USD", "CAD", "AUD", "INR"]),
  effective: z.iso.date().or(z.literal("")),
  end: z.iso.date().or(z.literal("")),
  notice: z.int().min(0).max(3650),
  metadata: z.string().max(3000),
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
export const draftSchema = z.strictObject({
  title: z.string().trim().min(1).max(140),
  body: z.string().max(80000).default(""),
  header: z.string().max(120).default(""),
  footer: z.string().max(120).default(""),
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
});
export type Draft = z.infer<typeof draftSchema>;

export function cents(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function amount(n: bigint) {
  return n / 100n + "." + String(n % 100n).padStart(2, "0");
}
export function price(item: Line) {
  if (!item.included) return 0n;
  const net =
    (cents(item.price) * BigInt(item.quantity) * BigInt(100 - item.discount) +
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
          amount(price(l)),
        ].join(" | ") +
        " |\n";
    body +=
      "**Total " +
      d.terms.currency +
      " " +
      amount(items.reduce((a, l) => a + price(l), 0n)) +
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
export function validateReady(d: Draft, pages: number, smtp: boolean) {
  const c = compile(d);
  if (
    !c.body.trim() ||
    [c.title, c.body, c.header, c.footer].some((s) => /{{|}}/.test(s))
  )
    throw new RangeError("Complete the document and fill every variable.");
  if (!d.parties.some((p) => p.role === "signer"))
    throw new RangeError("Add at least one signer.");
  if (new Set(d.parties.map((p) => p.email)).size !== d.parties.length)
    throw new RangeError("Each recipient needs a distinct email.");
  for (const p of d.parties) {
    if (!p.name || !z.email().safeParse(p.email).success)
      throw new RangeError("Enter each recipient’s name and email.");
    if ((p.otp || p.role === "copy") && !smtp)
      throw new RangeError(
        "Configure SMTP for email codes and copy recipients.",
      );
  }
  for (const [i, f] of d.fields.entries()) {
    if (
      f.page > pages ||
      !["signer", "witness"].includes(d.parties[f.party]?.role)
    )
      throw new RangeError(
        "Assign every field to a signer or witness on a valid page.",
      );
    if (
      f.when !== -1 &&
      (f.when >= i ||
        d.fields[f.when].type !== "checkbox" ||
        d.fields[f.when].party !== f.party)
    )
      throw new RangeError("Use an earlier checkbox for the same recipient.");
    if (["dropdown", "radio"].includes(f.type) && !f.options.trim())
      throw new RangeError("Add field choices.");
  }
}
export type Status =
  | "Draft"
  | "In review"
  | "Approved"
  | "In progress"
  | "Completed"
  | "Declined"
  | "Voided"
  | "Expired";
export type Summary = {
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
  versions: { at: string; revision: number }[];
  digest: string;
  fingerprint: string;
  sealed: boolean;
  links: { index: number; url: string }[];
  deliveries: { email: string; state: string; kind: string }[];
};
