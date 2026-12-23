import { useMemo, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import {
  calendarEvents,
  calendarFile,
  monthPage,
  type CalendarEvent,
} from "../shared/calendar";
import { date, type ViewProps } from "./ui";
import "./calendar.css";

const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const monthName = (month: string) =>
  new Date(`${month}-01`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
function save(events: CalendarEvent[], month: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([calendarFile(events)], { type: "text/calendar;charset=utf-8" }),
  );
  link.download = `ownvero-sign-${month}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function AgreementCalendar({
  data,
  open,
}: Pick<ViewProps, "data" | "open">) {
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  const [month, setMonth] = useState(today.slice(0, 7)),
    [day, select] = useState("");
  const events = useMemo(
    () => calendarEvents(data.documents, data.tasks),
    [data.documents, data.tasks],
  );
  const { weeks, previous, next } = monthPage(month);
  const current = events.filter((e) => e.date.startsWith(month));
  const visible = day ? current.filter((e) => e.date === day) : current;
  const months = Array.from(new Set(events.map((e) => e.date.slice(0, 7))));
  const notices = events.filter(
    (e) =>
      e.until && e.date.slice(0, 7) <= month && e.until.slice(0, 7) >= month,
  );
  const change = (key: string) => {
    setMonth(key);
    select("");
  };
  return (
    <section className="agreementCalendar" aria-label="Agreement calendar">
      <VStack gap={4}>
        <header className="flex">
          <h2 aria-live="polite">{monthName(month)}</h2>
          <section className="flex">
            <button
              type="button"
              className="icon"
              aria-label="Previous month"
              disabled={!previous}
              onClick={() => change(previous)}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => change(today.slice(0, 7))}
            >
              Today
            </button>
            <button
              type="button"
              className="icon"
              aria-label="Next month"
              disabled={!next}
              onClick={() => change(next)}
            >
              <ChevronRight />
            </button>
          </section>
          {months.length > 0 && (
            <select
              aria-label="Jump to a month with events"
              value=""
              onChange={(e) => change(e.target.value)}
            >
              <option value="" disabled>
                Months with events
              </option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => save(current, month)}
            disabled={!current.length}
          >
            <Download />
            Export month (.ics)
          </button>
        </header>
        <p>
          Signed agreement dates and open obligations across the workspace.
          Select a highlighted day to filter the agenda.
        </p>
        <table aria-label={monthName(month)}>
          <thead>
            <tr>
              {weekdays.map((name) => (
                <th key={name} scope="col" abbr={name}>
                  {name.slice(0, 3)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.join("")}>
                {week.map((key, i) => {
                  const list = current.filter((e) => e.date === key);
                  const first = list[0];
                  const number = key && (
                    <time
                      dateTime={key}
                      aria-current={key === today ? "date" : undefined}
                    >
                      {Number(key.slice(-2))}
                    </time>
                  );
                  return (
                    <td key={weekdays[i]}>
                      {first ? (
                        <button
                          type="button"
                          aria-pressed={day === key}
                          aria-label={`${date(key)}, ${list.length} ${list.length === 1 ? "event" : "events"}, ${first.kind}, ${first.task || first.title}`}
                          onClick={() => select(day === key ? "" : key)}
                        >
                          {number}
                          <strong>{list.length}</strong>
                          <span>{first.kind}</span>
                          <small>{first.task || first.title}</small>
                        </button>
                      ) : (
                        number
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <section>
          <header className="flex">
            <h2 aria-live="polite">
              {day ? date(day) : "Agenda"} · {visible.length}
            </h2>
            {day && (
              <button className="text" type="button" onClick={() => select("")}>
                Show full month
              </button>
            )}
          </header>
          {visible.map((e) => (
            <button
              className="row"
              key={e.id}
              type="button"
              onClick={() => open(e.doc)}
            >
              <time dateTime={e.date}>{date(e.date)}</time>
              <b>{e.kind}</b>
              <span>
                {e.task && <>{e.task} · </>}
                {e.title}
              </span>
              {e.assigned && <small>{e.assigned}</small>}
              <ChevronRight />
            </button>
          ))}
          {!current.length && <p>No events this month.</p>}
        </section>
        {notices.length > 0 && (
          <section>
            <h2>Notice periods this month</h2>
            {notices.map((e) => (
              <button
                className="row"
                key={e.id}
                type="button"
                onClick={() => open(e.doc)}
              >
                <b>{e.title}</b>
                <small>
                  {date(e.date)} – {date(e.until)}
                </small>
                <ChevronRight />
              </button>
            ))}
          </section>
        )}
      </VStack>
    </section>
  );
}
