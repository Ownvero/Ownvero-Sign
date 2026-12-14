import { useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import type { Summary } from "../shared/model";
import { api, Input, Primary, Select, useAction, type ViewProps } from "./ui";

export function ChangeDraft({
  id,
  open,
}: {
  id: string;
  open: ViewProps["open"];
}) {
  const { busy, error, run } = useAction();
  const [key] = useState(() => crypto.randomUUID());
  return (
    <details>
      <summary>Propose a change</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          void run(async () => {
            const child = await api<{ id: string }>(
              "documents/" + id + "/change",
              { ...Object.fromEntries(new FormData(form)), key },
            );
            open(child.id);
          });
        }}
      >
        <VStack gap={3}>
          <p>
            Prepare a separate draft referencing the signed PDF. Review the
            wording and add recipients before sending. Check the effects on your
            original agreement with an authorised reviewer.
          </p>
          <label className="input">
            Change type
            <select name="kind">
              {["Amendment", "Variation", "Extension", "Termination"].map(
                (k) => (
                  <option key={k}>{k}</option>
                ),
              )}
            </select>
          </label>
          <Input type="date" label="Proposed date" name="effective" required />
          <label className="input">
            Proposed wording
            <textarea name="text" rows={5} required maxLength={8000} />
          </label>
          {error}
          <Primary label="Prepare linked draft" submit busy={busy} />
        </VStack>
      </form>
    </details>
  );
}

type Plan = {
  digest: string;
  rows: {
    id: string;
    title: string;
    party: string;
    before: string | number;
    after: string | number;
  }[];
};
export function Portfolio({
  docs,
  refresh,
}: {
  docs: Summary[];
  refresh: ViewProps["refresh"];
}) {
  const { busy, error, run } = useAction();
  const [selected, set] = useState<string[]>([]),
    [operation, action] = useState("notice"),
    [notice, days] = useState("30"),
    [plan, review] = useState<Plan>(),
    [noticeText, tell] = useState("");
  const change = {
    docs: selected,
    operation,
    notice: operation === "notice" ? Number(notice) : undefined,
  };
  return (
    <details>
      <summary>Update agreements together</summary>
      <VStack gap={3}>
        <p>
          Choose up to 50 agreements from this list. Archiving hides renewal
          alerts and calendar dates. Assigned obligations remain open. These
          changes leave signed files untouched.
        </p>
        {plan ? (
          <>
            <h2>
              Review {operation === "notice" ? "notice days" : "archive status"}
            </h2>
            {plan.rows.map((r) => (
              <article key={r.id} className="row">
                <b>{r.title}</b>
                <small>{r.party}</small>
                <p>
                  {r.before} → {r.after}
                </p>
              </article>
            ))}
            <section className="flex">
              <button
                type="button"
                disabled={busy}
                className="text"
                onClick={() => review(undefined)}
              >
                Back to selection
              </button>
              <Primary
                label="Apply changes"
                busy={busy}
                action={() =>
                  void run(async () => {
                    const result = await api<{ updated: number }>("portfolio", {
                      ...change,
                      reviewed: plan.digest,
                    });
                    review(undefined);
                    set([]);
                    tell(result.updated + " agreements updated");
                    await refresh();
                  })
                }
              />
            </section>
          </>
        ) : (
          <>
            <section className="formgrid">
              <Select
                label="Change"
                value={operation}
                onChange={action}
                options={[
                  ["notice", "Set notice days"],
                  ["archive", "Archive"],
                  ["restore", "Restore from archive"],
                ]}
              />
              {operation === "notice" && (
                <Input
                  type="number"
                  label="New notice days"
                  min={0}
                  max={3650}
                  value={notice}
                  onChange={(e) => days(e.target.value)}
                />
              )}
            </section>
            {docs.map((d) => (
              <label key={d.id} className="check">
                <input
                  type="checkbox"
                  checked={selected.includes(d.id)}
                  disabled={
                    busy || (!selected.includes(d.id) && selected.length === 50)
                  }
                  onChange={(e) =>
                    set(
                      e.target.checked
                        ? [...selected, d.id]
                        : selected.filter((id) => id !== d.id),
                    )
                  }
                />
                {d.title} · {d.terms.counterparty} ·{" "}
                {d.archived ? "Archived" : "Active"}
              </label>
            ))}
            {!docs.length && <p>No agreements in this view.</p>}
            <Primary
              label={"Review selection · " + selected.length}
              busy={busy}
              disabled={!selected.length || (operation === "notice" && !notice)}
              action={() =>
                void run(async () => {
                  tell("");
                  review(await api<Plan>("portfolio", change));
                })
              }
            />
          </>
        )}
        {error}
        {noticeText && <output>{noticeText}</output>}
      </VStack>
    </details>
  );
}
