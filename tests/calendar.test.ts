import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calendarEvents,
  noticeStart,
  monthPage,
  calendarFile,
} from "../shared/calendar.js";
import { emptyTerms } from "../shared/model.js";
const signed = {
  id: "a",
  title: "Lease",
  status: "Completed" as const,
  terms: {
    ...emptyTerms,
    effective: "2023-12-21",
    end: "2024-03-30",
    notice: 30,
  },
};
const task = {
  id: "t",
  title: "Pay rent",
  doc: "a",
  assigned: "a@example.test",
  done: false,
  due: "2024-02-29",
};
test("the agreement calendar uses signed terms, includes open tasks only for visible records and subtracts calendar days across leap day", () => {
  const events = calendarEvents(
    [signed, { ...signed, id: "b", status: "Draft" }],
    [
      task,
      { ...task, id: "closed", done: true },
      { ...task, id: "hidden", doc: "outside" },
    ],
  );
  assert.deepEqual(
    events.map((e) => [e.doc, e.date, e.kind]),
    [
      ["a", "2023-12-21", "Effective"],
      ["a", "2024-02-29", "Notice deadline"],
      ["a", "2024-02-29", "Obligation"],
      ["a", "2024-03-30", "Expiry"],
    ],
  );
  assert.equal(events[1].until, signed.terms.end);
});

test("zero notice produces one expiry, invalid dates are ignored and DST has no effect", () => {
  const entries = calendarEvents(
    [
      {
        ...signed,
        terms: {
          ...signed.terms,
          effective: "2026-02-29",
          end: "2026-01-10",
          notice: 0,
        },
      },
    ],
    [],
  );
  assert.deepEqual(
    entries.map((e) => e.kind),
    ["Expiry"],
  );
  assert.equal(
    noticeStart({ ...emptyTerms, end: "2026-04-01", notice: 4 }),
    "2026-03-28",
  );
  assert.equal(
    noticeStart({ ...emptyTerms, end: "2026-01-01", notice: 1 }),
    "2025-12-31",
  );
});
test("month pages start on Monday, align leap days, cross year boundaries and reject impossible months", () => {
  const feb = monthPage("2024-02");
  assert.deepEqual(feb.weeks[0].slice(0, 4), ["", "", "", "2024-02-01"]);
  assert.equal(feb.weeks[4][3], "2024-02-29");
  assert.equal(feb.weeks[4][4], "");
  assert.equal(monthPage("2026-03").weeks.length, 6);
  assert.equal(monthPage("2026-01").previous, "2025-12");
  assert.equal(monthPage("2026-12").next, "2027-01");
  assert.throws(() => monthPage("2026-13"), RangeError);
});
test("iCalendar export uses date-only entries, folds Unicode safely, escapes text and omits assignee addresses", () => {
  const events = calendarEvents(
    [signed],
    [{ ...task, title: `A, B; C\r\nATTENDEE:test ${"🌳".repeat(60)}` }],
  );
  const file = calendarFile(events, new Date("2026-02-01T00:30:00Z"));
  const lines = file.split("\r\n");
  assert(lines.every((line) => Buffer.byteLength(line) <= 75));
  assert.equal(lines.filter((line) => line === "BEGIN:VEVENT").length, 4);
  assert(lines.includes("DTSTART;VALUE=DATE:20240229"));
  assert(lines.includes("DTSTAMP:20260201T003000Z"));
  assert(!file.includes(task.assigned));
  assert(!lines.some((line) => line.startsWith("ATTENDEE:")));
  assert(
    file
      .replaceAll("\r\n ", "")
      .includes(`A\\, B\\; C\\nATTENDEE:test ${"🌳".repeat(60)}`),
  );
});
