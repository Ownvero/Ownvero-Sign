import { useCallback, useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { emptyTerms, type Terms } from "../shared/model";
import { api, date, Input, Primary, useAction, type ViewProps } from "./ui";
import { TermsForm } from "./detail";

type IntakeRequest = {
  id: string;
  created: string;
  title: string;
  terms: Terms;
  requester: string;
  reviewer?: string;
  brief: string;
  reason?: string;
  doc?: string;
};

export function Intake({ data, open }: Pick<ViewProps, "data" | "open">) {
  const [items, list] = useState<IntakeRequest[]>(),
    [terms, change] = useState(emptyTerms),
    [notice, tell] = useState("");
  const { error, busy, run } = useAction();
  const load = useCallback(
    async () => list(await api<IntakeRequest[]>("intake")),
    [],
  );
  useEffect(() => {
    void run(load);
  }, [load, run]);
  const pending = items?.filter((r) => !r.doc && !r.reason);
  return (
    <details>
      <summary>
        Contract requests
        {pending?.length ? " · " + pending.length + " open" : ""}
      </summary>
      <VStack gap={4}>
        <p>
          Send your brief to the workspace editors. They can start a draft with
          the agreed details. Your brief stays in the request.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            void run(async () => {
              await api("intake", {
                ...Object.fromEntries(new FormData(form).entries()),
                terms,
              });
              form.reset();
              change(emptyTerms);
              tell("Request submitted");
              await load();
            });
          }}
        >
          <VStack gap={3}>
            <Input
              label="Requested title"
              name="title"
              maxLength={140}
              required
            />
            <Input
              label="Brief for the editor"
              name="brief"
              maxLength={1500}
              required
            />
            <TermsForm terms={terms} update={change} />
            <p>Include the contract type and counterparty.</p>
            <Primary label="Submit request" submit busy={busy} />
          </VStack>
        </form>
        {error}
        {notice && <output>{notice}</output>}
        <header className="line">
          <h2>
            {data.user.role === "viewer" ? "Your requests" : "Request history"}
          </h2>
          <button
            type="button"
            className="text"
            disabled={busy}
            onClick={() => void run(load)}
          >
            Refresh requests
          </button>
        </header>
        {items?.length === 0 && <p>No requests yet</p>}
        {!items && busy && <p>Loading requests…</p>}
        {items?.map((r) => (
          <details key={r.id}>
            <summary>
              {r.title} · {r.doc ? "Accepted" : r.reason ? "Declined" : "Open"}
            </summary>
            <VStack gap={3}>
              <small>
                {r.requester} · {date(r.created)}
              </small>
              <b>{r.brief}</b>
              <p>
                {r.terms.kind} · {r.terms.counterparty} · {r.terms.currency}{" "}
                {r.terms.value || "—"} · {r.terms.department || "No department"}{" "}
                · {r.terms.risk || "Unassessed"} risk
              </p>
              <p>
                {date(r.terms.effective)} – {date(r.terms.end)} ·{" "}
                {r.terms.notice} days’ notice
              </p>
              {r.terms.metadata && <p>{r.terms.metadata}</p>}
              {r.doc ? (
                <button
                  type="button"
                  className="text"
                  onClick={() => r.doc && open(r.doc)}
                >
                  Open document created by {r.reviewer}
                </button>
              ) : r.reason ? (
                <p>
                  Declined by {r.reviewer} · {r.reason}
                </p>
              ) : (
                data.user.role !== "viewer" && (
                  <section className="flex">
                    <Primary
                      label="Accept and draft"
                      busy={busy}
                      action={() =>
                        void run(async () => {
                          const draft = await api<{ id: string }>(
                            "intake/" + r.id,
                            { action: "accept" },
                          );
                          open(draft.id);
                        })
                      }
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        const reason = prompt(
                          "Why are you declining this request?",
                        );
                        if (reason)
                          void run(async () => {
                            await api("intake/" + r.id, {
                              action: "decline",
                              reason,
                            });
                            tell("Request declined");
                            await load();
                          });
                      }}
                    >
                      Decline request
                    </button>
                  </section>
                )
              )}
            </VStack>
          </details>
        ))}
      </VStack>
    </details>
  );
}
