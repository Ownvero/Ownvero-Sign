import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, FileText } from "lucide-react";
import { api, Dialog, fail, go, Input } from "./ui";
import type { Dashboard, Summary } from "../shared/model";

export function Finder({
  areas,
  close,
  data,
}: {
  areas: string[];
  close: () => void;
  data: Dashboard;
}) {
  const [query, search] = useState(""),
    [found, list] = useState<Summary[]>([]),
    [status, note] = useState("");
  const field = useRef<HTMLFieldSetElement>(null);
  const term = query.trim().toLowerCase();
  useEffect(() => {
    field.current?.querySelector("input")?.focus();
  }, []);
  useEffect(() => {
    let current = true;
    if (!term) {
      list([]);
      note("");
      return;
    }
    list([]);
    note("Searching…");
    const timer = setTimeout(async () => {
      try {
        const result = await api<Pick<Dashboard, "documents">>(
          "v1/documents?limit=12&q=" + encodeURIComponent(term),
        );
        if (current) {
          list(result.documents);
          note("");
        }
      } catch (error) {
        if (current) note(fail(error));
      }
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term]);
  const pages = areas.filter((a) => a.toLowerCase().includes(term));
  const local = data.documents.filter((d) =>
    (d.title + " " + d.terms.counterparty).toLowerCase().includes(term),
  );
  const docs = [
    ...new Map([...local, ...found].map((d) => [d.id, d])).values(),
  ].slice(0, 12);
  function select(path: string) {
    close();
    go(path);
  }
  return (
    <Dialog title="Find documents or go to" close={close}>
      <fieldset
        aria-label="Workspace search and results"
        ref={field}
        onKeyDown={(e) => {
          if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
          const choices = Array.from(
            e.currentTarget.querySelectorAll("button"),
          );
          if (!choices.length) return;
          const index = choices.findIndex(
            (item) => item === document.activeElement,
          );
          if (e.key === "Enter") {
            if (index === -1 && !e.nativeEvent.isComposing) {
              e.preventDefault();
              choices[0].click();
            }
            return;
          }
          e.preventDefault();
          choices[
            index < 0
              ? e.key === "ArrowUp"
                ? choices.length - 1
                : 0
              : (index + (e.key === "ArrowDown" ? 1 : -1) + choices.length) %
                choices.length
          ].focus();
        }}
      >
        <Input
          label="Search by title, text, counterparty or workspace area"
          value={query}
          onChange={(e) => search(e.target.value)}
          maxLength={150}
        />
        {pages.map((a) => (
          <button
            className="row"
            type="button"
            key={a}
            onClick={() => select(a)}
          >
            {a}
            <ArrowUpRight />
          </button>
        ))}
        {docs.map((d) => (
          <button
            className="row"
            type="button"
            key={d.id}
            onClick={() => select("document/" + d.id)}
          >
            <FileText />
            {d.title}
            <small>{d.status}</small>
          </button>
        ))}
        <p role="status">
          {status ||
            (!pages.length && !docs.length
              ? "No results. Try another search."
              : "")}
        </p>
      </fieldset>
    </Dialog>
  );
}
