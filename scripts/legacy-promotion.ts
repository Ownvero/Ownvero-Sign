import { z } from "zod";
import { memberSQL, type DB } from "../server/db.js";
import { create } from "../server/drafts.js";
import { draftSchema, type User, type Draft } from "../shared/model.js";
import { sorted } from "./legacy-source.js";

const id = z.string().min(1).max(200);
const ids = z
  .array(id)
  .max(10000)
  .refine((list) => new Set(list).size === list.length);
export const selectionSchema = z.strictObject({
  contacts: ids.default([]),
  builders: ids.default([]),
  members: z
    .array(z.strictObject({ source: id, target: z.uuid() }))
    .max(10000)
    .default([]),
});
type Selection = z.infer<typeof selectionSchema>;
type Promotion =
  | { kind: "draft"; id: string; draft: Draft }
  | { kind: "template" | "contact"; id: string; name: string; data: string }
  | { kind: "member"; id: string; target: string; role: string; email: string };

// Convert only source types that can be represented without silently changing
// amounts, positions or field obligations. The exact V1 JSON remains staged.
const blockId = z.string().min(1).max(64);
const text = z
  .string()
  .max(5000)
  .refine(
    (s) =>
      !s
        .split(/\r?\n/)
        .some(
          (line) =>
            /^(?:---$|\[(?:image|page):|\||#{1,3}\s+)| \|\| /.test(
              line.trim(),
            ) || line.includes("{{#"),
        ),
  );
const content = z.object({
  version: z.literal(1),
  variables: z
    .array(
      z.object({
        key: z.string().regex(/^[a-zA-Z]\w{0,39}$/),
        value: z.string().max(200).default(""),
      }),
    )
    .max(50),
  blocks: z
    .array(
      z.discriminatedUnion("type", [
        z.object({
          type: z.literal("heading"),
          id: blockId,
          level: z.int().min(1).max(3),
          text,
        }),
        z.object({ type: z.literal("paragraph"), id: blockId, text }),
        z.object({
          type: z.literal("list"),
          id: blockId,
          items: z.array(text),
          style: z.enum(["bullet", "number"]),
        }),
        z.object({ type: z.literal("pageBreak"), id: blockId }),
      ]),
    )
    .max(300),
});

export function textDraft(title: string, source: unknown): Draft {
  const parsed = content.safeParse(source);
  if (!parsed.success)
    throw new Error(
      "Unsupported builder content. Preserve the original in staging and review manually.",
    );
  const { blocks, variables } = parsed.data;
  const names = new Map(variables.map((v) => [v.key.toLowerCase(), v.key]));
  if (names.size !== variables.length)
    throw new Error("Duplicate legacy variable");
  const body = blocks
    .map((b) => {
      switch (b.type) {
        case "heading":
          return `${"#".repeat(b.level)} ${b.text}`;
        case "paragraph":
          return b.text;
        case "list":
          return b.items
            .map(
              (line, i) =>
                (b.style === "bullet" ? "- " : `${String(i + 1)}. `) + line,
            )
            .join("\n");
        case "pageBreak":
          return "---";
        default:
          throw new Error("Unsupported builder block");
      }
    })
    .join("\n")
    .replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, name: string) => {
      const key = names.get(name.toLowerCase());
      if (!key) throw new Error("Unsupported legacy variable");
      return `{{${key}}}`;
    });
  return draftSchema.parse({
    title,
    body,
    variables: Object.fromEntries(variables.map((v) => [v.key, v.value])),
  });
}

export async function planPromotions(
  db: DB,
  org: string,
  selection?: Selection,
) {
  const result: Promotion[] = [];
  if (!selection) return result;
  async function selected(kind: string, keys: string[]) {
    if (!keys.length) return [];
    const rows = (
      await db.query(
        `select payload from legacy_inventory where org=$1 and kind=$2 and payload->>'id'=any($3)
      order by (payload->>'id') collate "C" for share`,
        [org, kind, keys],
      )
    ).rows;
    if (rows.length !== keys.length)
      throw new Error(`Missing, duplicate or foreign selection in ${kind}`);
    return rows.map((r) => r.payload);
  }
  const contacts = new Set<string>();
  for (const row of await selected("signers", selection.contacts)) {
    const data = z.email().max(200).parse(row.email).toLowerCase();
    if (contacts.has(data)) throw new Error("Duplicate contact selected");
    contacts.add(data);
    result.push({
      kind: "contact",
      id: row.id,
      name: z.string().trim().min(1).max(90).parse(row.name),
      data,
    });
  }
  for (const row of await selected("builder_documents", selection.builders)) {
    if (row.envelope_id)
      throw new Error("Linked builders must remain in staging");
    const draft = textDraft(row.title, row.content);
    if (row.is_template)
      result.push({
        kind: "template",
        id: row.id,
        name: draft.title,
        data: JSON.stringify(draft),
      });
    else result.push({ kind: "draft", id: row.id, draft });
  }
  const mappings = new Map(selection.members.map((m) => [m.source, m.target]));
  for (const row of await selected(
    "users",
    selection.members.map((m) => m.source),
  )) {
    const target = mappings.get(row.id);
    const member = (
      await db.query(
        "select role,email from members where id=$1 and org=$2 and not suspended for share",
        [target, org],
      )
    ).rows[0];
    if (
      !member ||
      !target ||
      member.email.toLowerCase() !== row.email.toLowerCase()
    )
      throw new Error(
        "Explicit member mapping must match an active workspace email",
      );
    result.push({
      kind: "member",
      id: row.id,
      target,
      role: member.role,
      email: member.email,
    });
  }
  return result;
}

export async function promote(
  db: DB,
  org: string,
  owner: string,
  items: Promotion[],
  existing: boolean,
) {
  const operator = (
    await db.query<User>(
      memberSQL +
        "where m.id=$1 and m.org=$2 and m.role='owner' and not m.suspended",
      [owner, org],
    )
  ).rows[0];
  if (!operator) throw new Error("Active owner required");
  for (const item of items) {
    const { kind, id } = item;
    const key = [org, kind, id];
    if (!existing) {
      let target: string;
      if (item.kind === "member") target = item.target;
      else if (item.kind === "draft")
        target = (await create(db, operator, { draft: item.draft })).id;
      else {
        if (
          (
            await db.query(
              "select 1 from assets where org=$1 and kind=$2 and ((kind='contact' and lower(data)=$3) or (kind='template' and name=$4))",
              [org, kind, item.data, item.name],
            )
          ).rowCount
        )
          throw new Error(
            "Resolve duplicate V2 contact or template before import",
          );
        target = (
          await db.query(
            "insert into assets(org,kind,name,data) values($1,$2,$3,$4) returning id",
            [org, kind, item.name, item.data],
          )
        ).rows[0].id;
      }
      await db.query(
        "insert into legacy_promotions(org,kind,legacy_id,target) values($1,$2,$3,$4)",
        [...key, target],
      );
    }
    const target = (
      await db.query(
        "select target from legacy_promotions where org=$1 and kind=$2 and legacy_id=$3 for share",
        key,
      )
    ).rows[0]?.target;
    if (!target) throw new Error("Target mapping drift");
    if (item.kind === "member") {
      if (target !== item.target) throw new Error("Target member drift");
    } else if (item.kind === "draft") {
      const doc = (
        await db.query(
          `select d.draft,d.terms,v.draft as first from docs d join versions v on v.doc=d.id and v.revision=1
      where d.org=$1 and d.id=$2 and d.owner=$3 and d.status='Draft' and d.revision=1 for share`,
          [org, target, owner],
        )
      ).rows[0];
      if (
        !doc ||
        sorted(doc.draft) !== sorted(item.draft) ||
        sorted(doc.first) !== sorted(item.draft) ||
        sorted(doc.terms) !== sorted(item.draft.terms)
      )
        throw new Error("Target draft drift");
    } else if (
      !(
        await db.query(
          "select id from assets where org=$1 and id=$2 and kind=$3 and name=$4 and data=$5 for share",
          [org, target, kind, item.name, item.data],
        )
      ).rowCount
    )
      throw new Error("Target asset drift");
  }
  if (
    Number(
      (
        await db.query(
          "select count(*) as n from legacy_promotions where org=$1",
          [org],
        )
      ).rows[0].n,
    ) !== items.length
  )
    throw new Error("Target mapping count drift");
}
