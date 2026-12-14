import { useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import type { Playbook } from "../server/intelligence";
import { api, Primary, useAction } from "./ui";

type Provider = { url: string; name: string };
export function ClauseDrafting({
  id,
  save,
  append,
  remaining,
}: {
  id: string;
  save: () => Promise<number>;
  append: (text: string) => void;
  remaining: number;
}) {
  const [settings, configure] = useState<{
    provider: Provider | null;
    playbook: Playbook;
  }>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    void api<NonNullable<typeof settings>>("intelligence/drafting")
      .then((value) => {
        if (active) configure(value);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, []);
  if (failed)
    return (
      <small role="alert">
        Could not load the workspace playbook. Reopen the draft to try again.
      </small>
    );
  if (!settings) return null;
  const { provider, playbook } = settings;
  const approved = playbook.rules.filter((r) => r.kind === "require");
  return (
    <>
      {!!approved.length && (
        <details>
          <summary>Approved wording · Playbook v{playbook.version}</summary>
          <ol className="events">
            {approved.map((r) => (
              <li key={r.label} style={{ overflowWrap: "anywhere" }}>
                <b>{r.label}</b>
                {[r.wording, r.alternative].filter(Boolean).map((text, n) => (
                  <VStack key={text} gap={1}>
                    <p>{text}</p>
                    {text.length > remaining ? (
                      <small>Too long to append to this draft.</small>
                    ) : (
                      <button
                        className="text"
                        type="button"
                        onClick={() => append(text)}
                      >
                        {n ? "Append alternative" : "Append approved line"}
                      </button>
                    )}
                  </VStack>
                ))}
              </li>
            ))}
          </ol>
        </details>
      )}
      {provider && (
        <Suggestion
          id={id}
          save={save}
          append={append}
          remaining={remaining}
          provider={provider}
        />
      )}
    </>
  );
}
function Suggestion({
  id,
  save,
  append,
  remaining,
  provider,
}: Parameters<typeof ClauseDrafting>[0] & { provider: Provider }) {
  const [brief, describe] = useState("");
  const [suggestion, show] = useState("");
  const [checked, approve] = useState(false);
  const { run, busy, error } = useAction();
  return (
    <details>
      <summary>Draft a clause with {provider.name}</summary>
      <VStack gap={3} style={{ overflowWrap: "anywhere" }}>
        <p>
          Only your brief goes to {provider.url}. Leave out names and private
          details.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !confirm(
                "Send this brief once to " +
                  provider.name +
                  " at " +
                  provider.url +
                  "?",
              )
            )
              return;
            void run(async () => {
              show("");
              approve(false);
              const revision = await save();
              const response = await api<{ wording: string }>(
                "intelligence/" + id + "/wording",
                { ...provider, brief, revision, consent: true },
              );
              show(response.wording);
            });
          }}
        >
          <VStack gap={2}>
            <label className="input">
              Describe the clause
              <textarea
                disabled={busy}
                required
                minLength={8}
                maxLength={1200}
                value={brief}
                placeholder="Require 30 days’ written notice before renewal."
                onChange={(e) => {
                  describe(e.target.value);
                  show("");
                  approve(false);
                }}
              />
            </label>
            <Primary submit busy={busy} label="Request wording" />
          </VStack>
        </form>
        {error}
        {suggestion && (
          <>
            <b>Suggested wording for review</b>
            <p>{suggestion}</p>
            <small>
              Check the wording, amounts and legal effects before adding the
              clause. Seek qualified advice where appropriate.
            </small>
            <label className="check">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => approve(e.target.checked)}
              />
              I have reviewed this wording for the current draft.
            </label>
            {suggestion.length > remaining && (
              <p role="alert">
                There is not enough room in this draft for the clause.
              </p>
            )}
            <Primary
              disabled={!checked || suggestion.length > remaining}
              label="Append reviewed clause"
              action={() => {
                if (!checked || suggestion.length > remaining) return;
                append(suggestion);
                show("");
                describe("");
                approve(false);
              }}
            />
          </>
        )}
      </VStack>
    </details>
  );
}
