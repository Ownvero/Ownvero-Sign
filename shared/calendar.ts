import type { Summary, Task, Terms } from "./model.js";

type DocumentDate = Pick<
  Summary,
  "id" | "status" | "title" | "terms" | "archived"
>;
export type CalendarEvent = {
  id: string;
  doc: string;
  date: string;
  kind: "Effective" | "Expiry" | "Notice deadline" | "Obligation";
  title: string;
  until?: string;
  task?: string;
  assigned?: string;
};

function valid(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value)
  );
}

// Terms and tasks are civil dates. Use midnight UTC for arithmetic only.
export function noticeStart({ end, notice }: Pick<Terms, "end" | "notice">) {
  if (!valid(end) || !Number.isInteger(notice) || notice < 1 || notice > 3650)
    return "";
  const date = new Date(end);
  date.setUTCDate(date.getUTCDate() - notice);
  return date.getUTCFullYear() < 1 ? "" : date.toISOString().slice(0, 10);
}

export function calendarEvents(documents: DocumentDate[], tasks: Task[]) {
  const events: CalendarEvent[] = [];
  const titles = new Map(documents.map((d) => [d.id, d.title]));
  for (const d of documents) {
    if (d.status !== "Completed" || d.archived) continue;
    const base = { doc: d.id, title: d.title };
    const { effective, end } = d.terms;
    if (valid(effective))
      events.push({
        ...base,
        id: `effective-${d.id}`,
        kind: "Effective",
        date: effective,
      });
    const deadline = noticeStart(d.terms);
    if (deadline)
      events.push({
        ...base,
        id: `notice-${d.id}`,
        kind: "Notice deadline",
        date: deadline,
        until: end,
      });
    if (valid(end))
      events.push({ ...base, id: `expiry-${d.id}`, kind: "Expiry", date: end });
  }
  for (const task of tasks) {
    const title = titles.get(task.doc);
    if (title && !task.done && valid(task.due))
      events.push({
        id: `task-${task.id}`,
        doc: task.doc,
        date: task.due,
        title,
        kind: "Obligation",
        task: task.title,
        assigned: task.assigned,
      });
  }
  return events.sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
}

export function monthPage(month: string) {
  const start = `${month}-01`;
  if (!valid(start)) throw new RangeError("Invalid month");
  const first = new Date(start);
  const offset = (first.getUTCDay() + 6) % 7;
  const relative = (change: number) => {
    const next = new Date(start);
    next.setUTCMonth(next.getUTCMonth() + change);
    return next.getUTCFullYear() > 9999 || next.getUTCFullYear() < 1
      ? ""
      : next.toISOString().slice(0, 7);
  };
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const days = end.getUTCDate();
  const weeks = Array.from(
    { length: Math.ceil((offset + days) / 7) },
    (_, week) =>
      Array.from({ length: 7 }, (_, column) => {
        const n = week * 7 + column - offset + 1;
        return n < 1 || n > days
          ? ""
          : `${month}-${String(n).padStart(2, "0")}`;
      }),
  );
  return { weeks, previous: relative(-1), next: relative(1) };
}

// RFC 5545 sections 3.1 and 3.6.1. A date-only event defaults to a single day.
function fold(line: string) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  let text = "",
    bytes = 0;
  for (const char of line) {
    const n = encoder.encode(char).length;
    if (bytes + n > 75) {
      text += "\r\n ";
      bytes = 1;
    }
    text += char;
    bytes += n;
  }
  return text;
}
function escapeText(text: string) {
  return text
    .replaceAll("\\", "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/[;,]/g, "\\$&")
    .replace(/\p{Cc}/gu, " ");
}
export function calendarFile(events: CalendarEvent[], now = new Date()) {
  const stamp = `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ownvero-Sign//Agreement Calendar//EN",
  ];
  for (const e of events) {
    const label = e.task ? `${e.task} · ${e.title}` : e.title;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${encodeURIComponent(e.id)}@ownvero-sign.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.date.replaceAll("-", "")}`,
      `SUMMARY:${e.kind} · ${escapeText(label)}`,
      "TRANSP:TRANSPARENT",
      "CLASS:PRIVATE",
      "END:VEVENT",
    );
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
