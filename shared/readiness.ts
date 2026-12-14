import {
  amount,
  blockers,
  cents,
  price,
  privateDelivery,
  type Draft,
  type DraftIssue,
  type Field,
  type Status,
  type Task,
} from "./model.js";
import { noticeStart } from "./calendar.js";

export function issues(
  d: Draft,
  pages: number,
  mail: boolean,
  codes: string[],
  internalReview=false,
) {
  const result = blockers(d, pages, mail, codes,internalReview);
  const advise = (tab: DraftIssue["tab"], message: string) =>
    result.push({ tab, block: false, message });
  if (
    !privateDelivery(d) && !(internalReview && d.assurance==="access") &&
    d.parties.some((p, i) => p.role !== "copy" && !p.otp && !codes[i])
  )
    advise(
      "Recipients",
      "Anyone with an unprotected link can act as its recipient. Add an access code for sensitive documents.",
    );
  const active = d.lines.filter((l) => l.included);
  const total = active.reduce((n, l) => n + price(l, d.terms.currency), 0n);
  if (
    active.length &&
    active.every((l) => l.period === "Once") &&
    d.terms.value &&
    total !== cents(d.terms.value, d.terms.currency)
  )
    advise(
      "Pricing",
      "The quote totals " +
        d.terms.currency +
        " " +
        amount(total, d.terms.currency) +
        ". Your internal agreement value is " +
        d.terms.value +
        ".",
    );
  if (d.images.length && d.body.includes("[page:"))
    advise(
      "Write",
      "Imported pages are images. Keep your original files and check each page.",
    );
  return result;
}

type FocusItem = {
  key: string;
  doc: string;
  title: string;
  kind: string;
  due: string;
  priority: number;
  hint: string;
};
type Item = {
  archived?: string | null;
  id: string;
  status: Status;
  title: string;
  terms: { end: string; notice: number };
  waiting?: string[];
  expires?: string | null;
};
export function priorities(
  documents: Item[],
  tasks: Pick<Task, "id" | "doc" | "due" | "title" | "done">[],
  today: string,
) {
  const active: FocusItem[] = [];
  const names = new Map(documents.map((d) => [d.id, d.title]));
  const soon = new Date(Date.parse(today) + 14 * 86400000)
    .toISOString()
    .slice(0, 10);
  for (const t of tasks)
    if (!t.done && t.due <= soon && names.has(t.doc))
      active.push({
        key: "task:" + t.id,
        doc: t.doc,
        title: t.title,
        kind:
          t.due < today
            ? "Overdue"
            : t.due === today
              ? "Due today"
              : "Obligation",
        hint: names.get(t.doc) || "",
        due: t.due,
        priority: t.due <= today ? 0 : 3,
      });
  for (const d of documents) {
    const add = (priority: number, kind: string, hint: string, due = "") =>
      active.push({
        key: d.id + ":" + kind,
        doc: d.id,
        title: d.title,
        priority,
        kind,
        hint,
        due,
      });
    if (d.status === "Approved") add(1, "Ready to send", "Approval complete");
    if (d.status === "Draft") add(5, "Draft", "Resume editing");
    if (
      ["In review", "In progress"].includes(d.status) &&
      d.expires &&
      d.expires.slice(0, 10) <= soon
    )
      add(
        2,
        "Request expires",
        d.waiting?.join(", ") || "Check recipients",
        d.expires.slice(0, 10),
      );
    const { end } = d.terms,
      notice = noticeStart(d.terms);
    if (
      d.status === "Completed" &&
      !d.archived &&
      end &&
      end >= today &&
      (notice || end) <= soon
    ) {
      if (notice && notice >= today)
        add(2, "Notice deadline", "Check renewal terms", notice);
      else
        add(
          2,
          "Expires",
          notice ? "Notice period has started" : "Check terms",
          end,
        );
    }
  }
  return active.sort(
    (a, b) => a.priority - b.priority || a.due.localeCompare(b.due),
  );
}
export function requiredAnswers(
  fields: (Field & { index: number })[],
  answers: Record<number, string>,
) {
  return fields
    .filter(
      (f) =>
        f.type !== "signature" &&
        f.required &&
        (f.when === -1 || answers[f.when] === "true") &&
        (f.type === "checkbox"
          ? answers[f.index] !== "true"
          : !answers[f.index]?.trim()),
    )
    .map((f) => f.index);
}
