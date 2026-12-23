import { createHash } from "node:crypto";
import { z } from "zod";
import {
  cents,
  draftSchema,
  emptyTerms,
  price,
  type Draft,
} from "../shared/model.js";

const name = z.string().trim().min(1).max(90);
const company = z.string().trim().min(1).max(140);
const email = z.email().max(200);
const ref = z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/);
const money = z
  .number()
  .nonnegative()
  .transform(String)
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/));
const line = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^|{}\r\n]+$/),
  description: z.string().trim().max(300).default(""),
  unitPrice: money,
  quantity: z.int().positive(),
  discountPercent: z.int(),
  taxRate: z.int(),
  billing: z.enum(["one_time", "monthly", "yearly"]),
  total: money,
});
const quote = z.object({
  id: ref,
  dealId: ref.nullable(),
  number: ref,
  title: z.string(),
  intro: z.string(),
  terms: z.string(),
  status: z.literal("draft"),
  expired: z.literal(false),
  depositPercent: z.literal(0),
  currency: z.enum(["GBP", "USD", "EUR", "CAD", "AUD", "INR"]),
  total: money,
  companyName: company,
  contactName: name,
  contactEmail: email,
  lines: z.array(line).min(1).max(60),
});
const contact = z.object({
  review_status: z.literal("accepted"),
  contact_scope: z.literal("Named person"),
  company,
  name,
  named_work_email: email,
});
const proposal = z.strictObject({
  title: z.string(),
  body: z.string().min(1),
  kind: z.string().min(1),
  company,
  approver: z.strictObject({ name, email }),
});
const envelope = z.strictObject({
  source: z.enum(["Ownvero CRM", "Business-Core", "AI Workforce", "Ownvero Leads"]),
  workspace: ref,
  record: ref,
  revision: ref,
  data: z.unknown(),
});
const digest = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const cycles = {
  one_time: "Once",
  monthly: "Monthly",
  yearly: "Annually",
} as const;

function mapDraft(input: z.infer<typeof envelope>, metadata: string): Draft {
  const { source, data, record } = input;
  if (source === "Ownvero CRM") {
    const q = quote.parse(data);
    if (q.id !== record) throw Error("Quote reference mismatch");
    const draft = draftSchema.parse({
      title: q.title,
      body: [
        q.intro,
        q.terms,
        ...q.lines
          .filter((l) => l.description)
          .map((l) => `${l.name} — ${l.description}`),
      ]
        .filter(Boolean)
        .join("\n\n"),
      parties: [
        {
          role: "signer",
          order: 1,
          otp: false,
          name: q.contactName,
          email: q.contactEmail,
        },
      ],
      terms: {
        ...emptyTerms,
        currency: q.currency,
        kind: "Quotation",
        counterparty: q.companyName,
        metadata: `${metadata}\n${JSON.stringify({ quote: q.number, deal: q.dealId })}`,
      },
      lines: q.lines.map((l) => ({
        name: l.name,
        price: l.unitPrice,
        quantity: l.quantity,
        tax: l.taxRate,
        discount: l.discountPercent,
        period: cycles[l.billing],
        included: true,
      })),
    });
    let sum = 0n;
    for (const [i, item] of draft.lines.entries()) {
      const value = price(item);
      if (value !== cents(q.lines[i].total))
        throw Error("Quote line total mismatch");
      sum += value;
    }
    if (sum !== cents(q.total)) throw Error("Quote total mismatch");
    return draft;
  }
  if (source === "Ownvero Leads") {
    const c = contact.parse(data);
    return draftSchema.parse({
      title: c.company,
      parties: [
        {
          name: c.name,
          email: c.named_work_email,
          role: "signer",
          order: 1,
          otp: false,
        },
      ],
      terms: { ...emptyTerms, counterparty: c.company, metadata },
    });
  }
  const p = proposal.parse(data);
  return draftSchema.parse({
    title: p.title,
    body: p.body,
    parties: [{ ...p.approver, role: "approver", order: 1, otp: false }],
    terms: { ...emptyTerms, kind: p.kind, counterparty: p.company, metadata },
  });
}

// Conversion is local. No authority comes from a DTO, status string or checksum.
// Callers authenticate the producer and collect a human review before creation.
export function prepareHandoff(raw: unknown) {
  const input = envelope.parse(raw);
  const { source, workspace, record, revision } = input;
  const mapping = {
    format: "Ownvero-Sign/handoff/1",
    source,
    workspace,
    record,
    revision,
  };
  const draft = mapDraft(input, JSON.stringify(mapping));
  const fingerprint = () => digest([mapping, draft]);
  const expected = fingerprint();
  return {
    draft,
    digest: expected,
    idempotencyKey: `handoff.${digest(mapping)}`,
    accept(reviewed: string) {
      if (reviewed !== expected || fingerprint() !== expected)
        throw Error("Review the current draft first");
      return { draft: structuredClone(draft) };
    },
  };
}
