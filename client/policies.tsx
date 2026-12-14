import { currencies } from "../shared/model";
import { useCallback, useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import type { RecordView } from "../shared/model";
import { api, Input, Primary, useAction, type ViewProps } from "./ui";
import { Review } from "./review";

type Rule = {
  id: string;
  criteria: {
    name: string;
    kind: string;
    department: string;
    risk: string;
    currency: string;
    minimum: string;
  };
  reviewer: string;
  email: string;
  active: boolean;
};
type Entry = {
  doc: string;
  revision: number;
  title: string;
  policy: string;
  decision?: "approve" | "decline";
  blocked: boolean;
};
type Inbox = { policies: Rule[]; queue: Entry[] };
export function Policies({ data, open }: Pick<ViewProps, "data" | "open">) {
  const { user, members } = data;
  const [inbox, set] = useState<Inbox>(),
    [item, view] = useState<{ doc: RecordView; rule: Rule }>();
  const { run, busy, error } = useAction();
  const load = useCallback(async () => set(await api<Inbox>("policies")), []);
  useEffect(() => {
    void run(load);
  }, [load, run]);
  async function decide(reviewed: string, decision: string) {
    if (!item) return;
    await api("documents/" + item.doc.id + "/policy", {
      policy: item.rule.id,
      revision: item.doc.revision,
      reviewed,
      decision,
    });
    view(undefined);
    void run(load);
  }
  return (
    <VStack gap={3}>
      {error}
      {!inbox && busy && <p>Loading approvals…</p>}
      {user.role === "owner" && (
        <details>
          <summary>
            Workspace approval rules · {inbox?.policies.length ?? 0} active
          </summary>
          <VStack gap={4}>
            <p>
              All matching rules must pass before anyone can send. A reviewer
              must be an active editor or owner and cannot approve a document
              they own. Assign someone who will not be preparing those drafts.
            </p>
            <p>
              Leave a condition blank to include all values. Missing details and
              other currencies require review. The threshold uses the larger of
              the recorded value and the first year’s quoted charges.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                void run(async () => {
                  await api("policies", Object.fromEntries(new FormData(form)));
                  form.reset();
                  await load();
                });
              }}
            >
              <VStack gap={3}>
                <section className="formgrid">
                  <Input
                    label="Rule name"
                    name="name"
                    required
                    maxLength={80}
                  />
                  <label className="input">
                    Reviewer
                    <select name="reviewer" required>
                      <option value="">Choose a member</option>
                      {members
                        .filter((m) => !m.suspended && m.role !== "viewer")
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.email}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Input label="Contract type" name="kind" maxLength={80} />
                  <Input label="Department" name="department" maxLength={80} />
                  <label className="input">
                    Minimum risk
                    <select name="risk">
                      <option value="">Any</option>
                      <option>Low</option>
                      <option>Medium</option>
                      <option>High</option>
                    </select>
                  </label>
                  <Input
                    label="Minimum value"
                    type="number"
                    min={0}
                    step="any"
                    name="minimum"
                  />
                  <label className="input">
                    Currency
                    <select name="currency">
                      {[...currencies].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                </section>
                <Primary label="Add approval rule" submit busy={busy} />
              </VStack>
            </form>
            {inbox?.policies.map(({ id, criteria: c, email, active }) => (
              <article className="row" key={id}>
                <section>
                  <b>
                    {c.name} · {email} {!active && "· Unavailable"}
                  </b>
                  <p>
                    {c.kind || "All types"} ·{" "}
                    {c.department || "All departments"} ·{" "}
                    {c.risk ? c.risk + " risk or higher" : "All risks"} ·{" "}
                    {c.minimum
                      ? c.currency + " " + c.minimum + " or more"
                      : "Any value"}
                  </p>
                </section>
                <button
                  className="text"
                  disabled={busy}
                  type="button"
                  onClick={() => {
                    if (
                      confirm(
                        "Retire this rule? Its approval will no longer be required, even for pending drafts.",
                      )
                    )
                      void run(async () => {
                        await api("policies/" + id + "/retire", {});
                        await load();
                      });
                  }}
                >
                  Retire
                </button>
              </article>
            ))}
          </VStack>
        </details>
      )}
      {inbox && inbox.policies.length > 0 && (
        <>
          <header className="line">
            <h2>Internal reviews</h2>
            <button
              type="button"
              className="text"
              disabled={busy}
              onClick={() => void run(load)}
            >
              Refresh approvals
            </button>
          </header>
          {inbox.queue.length === 0 && <p>No drafts match the active rules.</p>}
          {inbox.queue.map((entry) => {
            const rule = inbox.policies.find((r) => r.id === entry.policy);
            if (!rule) return null;
            return (
              <article className="row" key={entry.policy + entry.doc}>
                <section>
                  <button
                    className="text"
                    type="button"
                    onClick={() => open(entry.doc)}
                  >
                    {entry.title} · v{entry.revision}
                  </button>
                  <p>
                    {rule.criteria.name} · {rule.email}
                  </p>
                </section>
                {entry.blocked ? (
                  <p>Ask the owner to assign a different reviewer.</p>
                ) : entry.decision ? (
                  <b>
                    {entry.decision === "approve"
                      ? "Approved"
                      : "Changes requested"}
                  </b>
                ) : rule.reviewer === user.id ? (
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const doc = await api<RecordView>(
                          "documents/" + entry.doc,
                        );
                        if (
                          doc.revision !== entry.revision ||
                          doc.status !== "Draft"
                        )
                          throw new Error("Draft changed. Refresh approvals.");
                        view({ doc, rule });
                      })
                    }
                  >
                    Review version
                  </button>
                ) : (
                  <small>Pending</small>
                )}
              </article>
            );
          })}
          <h2>Recipient approvals</h2>
        </>
      )}
      {item && (
        <Review
          draft={item.doc.draft}
          codes={[]}
          mail={data.smtp}
          back={() => view(undefined)}
          policy={{
            title: item.rule.criteria.name + " · v" + item.doc.revision,
            decline: (digest) => decide(digest, "decline"),
          }}
          send={(digest) => decide(digest, "approve")}
        />
      )}
    </VStack>
  );
}
