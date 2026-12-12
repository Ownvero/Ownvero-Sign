import { Fragment, useMemo, useRef, useState } from "react";
import { redline, type Comparison } from "../shared/redline";
import "./redline.css";

export function Redline({
  before,
  body,
  disabled,
  apply,
}: {
  before: string;
  body: string;
  disabled: boolean;
  apply: (diff: Comparison, index: number) => void;
}) {
  const diff = useMemo(() => redline(before, body), [before, body]);
  const [message, announce] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const count = diff.changes.length;
  function revert(index: number) {
    try {
      apply(diff, index);
      announce(
        `Change ${index + 1} reverted in the current draft. You can undo it in Studio.`,
      );
      heading.current?.focus();
    } catch (error) {
      announce(
        error instanceof Error
          ? error.message
          : "Reopen the comparison to try again.",
      );
    }
  }
  return (
    <section className="redline" aria-label="Body comparison">
      <h3 ref={heading} tabIndex={-1}>
        {!count
          ? "No body changes"
          : diff.grouped
            ? "Large body rewrite"
            : `${count} body ${count === 1 ? "change" : "changes"}`}
      </h3>
      <p role="status">{message}</p>
      {count > 0 && (
        <>
          <p>
            <del>Removed</del> from the selected version · <ins>Added</ins> in
            the current draft
          </p>
          {diff.grouped && (
            <p>
              This rewrite is shown as a single block. Review both texts below
              before restoring the whole version.
            </p>
          )}
          <article aria-label="Changes in context">
            {diff.changes.map((change, index) => {
              const prior = diff.changes[index - 1];
              const start = prior ? prior.start + prior.added.length : 0;
              return (
                <Fragment key={`${change.start}-${change.added.length}`}>
                  {body.slice(start, change.start)}
                  {change.removed && (
                    <del>
                      <span className="redlineLabel">Removed </span>
                      {change.removed}
                    </del>
                  )}
                  {change.added && (
                    <ins>
                      <span className="redlineLabel">Added </span>
                      {change.added}
                    </ins>
                  )}
                  {!diff.grouped && (
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`Revert change ${index + 1}`}
                      onClick={() => revert(index)}
                    >
                      Revert {index + 1}
                    </button>
                  )}
                  {index === count - 1 &&
                    body.slice(change.start + change.added.length)}
                </Fragment>
              );
            })}
          </article>
        </>
      )}
    </section>
  );
}
