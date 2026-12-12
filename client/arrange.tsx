import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useState } from "react";

// Keep separators byte-for-byte. A table, list or contiguous group of lines moves together.
export function Arrange({
  body,
  onChange,
}: {
  body: string;
  onChange: (body: string) => void;
}) {
  const [message, announce] = useState("");
  const [drag, setDrag] = useState<number>();
  const parts = body.split(/(\n{2,})/);
  const positions = parts.flatMap((text, i) =>
    i % 2 === 0 && text.trim() ? [i] : [],
  );
  if (positions.length < 2 || positions.length > 150) return null;
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= positions.length) return;
    const blocks = positions.map((i) => parts[i]);
    blocks.splice(to, 0, ...blocks.splice(from, 1));
    positions.forEach((p, i) => {
      parts[p] = blocks[i];
    });
    onChange(parts.join(""));
    announce(
      "Block " +
        (from + 1) +
        " moved to position " +
        (to + 1) +
        ". Check the preview and field positions.",
    );
  }
  return (
    <details className="arrange">
      <summary>Arrange content</summary>
      <small>
        Leave a blank line between blocks. Drag a block or use the arrows to
        move it.
      </small>
      <ol>
        {positions.map((p, i) => (
          <li
            key={String(i + 1)}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", parts[p]);
              setDrag(i);
            }}
            onDragOver={(e) => {
              if (drag !== undefined) e.preventDefault();
            }}
            onDrop={(e) => {
              if (drag !== undefined) {
                e.preventDefault();
                move(drag, i);
                setDrag(undefined);
              }
            }}
            onDragEnd={() => setDrag(undefined)}
          >
            <GripVertical aria-hidden="true" />
            <p title={parts[p].slice(0, 120)}>{parts[p].slice(0, 120)}</p>
            <button
              type="button"
              className="icon"
              aria-label={"Move block " + (i + 1) + " up"}
              disabled={!i}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              className="icon"
              aria-label={"Move block " + (i + 1) + " down"}
              disabled={i === positions.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown />
            </button>
          </li>
        ))}
      </ol>
      <small role="status">{message}</small>
    </details>
  );
}
