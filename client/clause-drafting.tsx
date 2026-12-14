import { useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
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
  const [provider, configure] = useState<Provider | null>(null);
  const [brief, describe] = useState("");
  const [suggestion, show] = useState("");
  const [checked, approve] = useState(false);
  const { run, busy, error } = useAction();
  useEffect(() => {
    let active = true;
    void api<Provider | null>("intelligence/drafting")
      .then((value) => {
        if (active) configure(value);
      })
      .catch(() => {
        /* Optional integration. Manual writing remains available. */
      });
    return () => {
      active = false;
    };
  }, []);
  if (!provider) return null;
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
