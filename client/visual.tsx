import { useLayoutEffect, useRef, useState } from "react";
import { Bold, Heading2, List, Plus, Trash2 } from "lucide-react";
import type { Draft } from "../shared/model";
import { VStack } from "@astryxdesign/core/Stack";

function Cell({
  label,
  value,
  change,
  focus,
  enter,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  focus: () => void;
  enter?: () => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || el.value !== value) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    };
    resize();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        resize();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [value]);
  return (
    <textarea
      aria-label={label}
      dir="auto"
      ref={input}
      rows={1}
      value={value}
      onFocus={focus}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          enter?.();
        }
      }}
      onChange={(e) => change(e.target.value.replace(/[\n\r]+/g, " "))}
    />
  );
}

// Both text and visual modes edit the same validated source. No editable HTML crosses the boundary.
export function Visual({
  draft,
  update,
  zoom,
}: {
  draft: Draft;
  update: (body: string) => void;
  zoom: number;
}) {
  const [index, select] = useState(0),
    paper = useRef<HTMLElement>(null);
  const rows = draft.body.split("\n");
  const current = Math.min(index, rows.length - 1);
  function replace(row: number, text: string) {
    const next = rows.slice();
    next[row] = text;
    update(next.join("\n"));
  }
  function focus(row: number) {
    select(row);
    requestAnimationFrame(() =>
      paper.current
        ?.querySelector<HTMLTextAreaElement>(
          '[data-block="' + row + '"] textarea',
        )
        ?.focus(),
    );
  }
  function add(row: number) {
    const next = rows.slice();
    next.splice(row + 1, 0, "");
    update(next.join("\n"));
    focus(row + 1);
  }
  function remove() {
    const next = rows.slice();
    next.splice(current, 1);
    update(next.join("\n"));
    focus(Math.max(0, current - 1));
  }
  function format(prefix: string) {
    const row = rows[current];
    const value = row.replace(/^(?:#{1,3}|[-*]) /, "");
    if (prefix === "**") {
      const start = row.slice(0, row.length - value.length);
      replace(
        current,
        start +
          (value.startsWith("**") && value.endsWith("**") && value.length >= 4
            ? value.slice(2, -2)
            : "**" + (value || "Important") + "**"),
      );
    } else replace(current, row.startsWith(prefix) ? value : prefix + value);
    focus(current);
  }
  const fixed = (s: string) => /^\[(page|image):\d+\]$/.test(s) || s === "---";
  const complex = (s: string) =>
    fixed(s) || s.includes(" || ") || /^\|.*\|$/.test(s);
  if (rows.length > 350)
    return <p>Use text mode for documents over 350 lines.</p>;
  return (
    <VStack gap={3}>
      <section className="tools" aria-label="Block formatting">
        {(
          [
            ["Heading", Heading2, "## "],
            ["Bold paragraph", Bold, "**"],
            ["List item", List, "- "],
          ] as const
        ).map(([title, Icon, prefix]) => (
          <button
            key={title}
            type="button"
            className="icon"
            title={title}
            disabled={complex(rows[current])}
            onClick={() => format(prefix)}
          >
            <Icon />
          </button>
        ))}
        <button type="button" className="text" onClick={() => add(current)}>
          <Plus /> Add paragraph
        </button>
        <button
          type="button"
          className="icon"
          title="Remove block"
          onClick={remove}
        >
          <Trash2 />
        </button>
      </section>
      <article
        className="manuscript"
        ref={paper}
        style={{ fontSize: zoom + "%" }}
      >
        <small>{draft.header}</small>
        <h2>{draft.title}</h2>
        {rows.map((line, i) => {
          const cell = (
            value: string,
            label: string,
            change: (s: string) => void,
          ) => (
            <Cell
              value={value}
              label={label}
              change={change}
              focus={() => select(i)}
              enter={() => add(i)}
            />
          );
          const table = /^\|.*\|$/.test(line),
            columns = line.includes(" || ");
          const prefix = line.match(/^(?:#{1,3}|[-*]) /)?.[0] ?? "";
          const plain = line.slice(prefix.length);
          const bold =
            plain.length >= 4 &&
            plain.startsWith("**") &&
            plain.endsWith("**") &&
            !plain.slice(2, -2).includes("**");
          const cells = table
            ? line.slice(1, -1).split("|")
            : columns
              ? line.split(" || ")
              : [];
          return (
            <section
              key={String(i + 1)}
              data-block={i}
              data-level={prefix.startsWith("#") ? prefix.length - 1 : 0}
              data-selected={current === i}
              data-bold={bold}
            >
              {fixed(line) ? (
                <button type="button" onClick={() => select(i)}>
                  {line === "---" ? (
                    "Page break"
                  ) : (
                    <img
                      alt={"Imported asset on line " + (i + 1)}
                      src={draft.images[Number(line.match(/\d+/)?.[0])]}
                    />
                  )}
                </button>
              ) : cells.length ? (
                cells.map((val, j) => (
                  <section
                    key={String(j + 1)}
                    className={table ? "gridcell" : "colcell"}
                  >
                    {cell(
                      val,
                      "Row " + (i + 1) + ", cell " + (j + 1),
                      (next) => {
                        cells[j] = next;
                        replace(
                          i,
                          table
                            ? "|" + cells.join("|") + "|"
                            : cells.join(" || "),
                        );
                      },
                    )}
                  </section>
                ))
              ) : (
                <>
                  {prefix.endsWith(" ") && !prefix.startsWith("#") ? "•" : null}
                  {cell(
                    bold ? plain.slice(2, -2) : plain,
                    "Block " + (i + 1),
                    (next) =>
                      replace(i, prefix + (bold ? "**" + next + "**" : next)),
                  )}
                </>
              )}
            </section>
          );
        })}
        <small>{draft.footer}</small>
      </article>
      <small>
        Press Enter to add a paragraph. Use PDF preview to check pagination and
        field positions.
      </small>
    </VStack>
  );
}
