import { useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import type { RecordView } from "../shared/model";
import { api, Input, Select, useAction } from "./ui";

type Source = { source: string; line: number; text?: string };
type Candidate = Source & { due: string; kind: string };
type Review = {
  candidates: Candidate[];
  total: number;
  email: string;
  editable: boolean;
  fingerprint: string;
  provider: { url: string; name: string } | null;
};

function Sources({ rows, title }: { rows: Source[]; title: string }) {
  return (
    <section>
      <h4>
        {title} · {rows.length}
      </h4>
      {rows.map((r) => (
        <article
          key={`${r.line}:${r.text || r.source}`}
          style={{ overflowWrap: "anywhere" }}
        >
          {r.text && <p>{r.text}</p>}
          <small>
            Line {r.line} · {r.source}
          </small>
        </article>
      ))}
    </section>
  );
}

function Accept({
  row,
  review,
  id,
  refresh,
}: {
  row: Candidate;
  review: Review;
  id: string;
  refresh?: () => Promise<void>;
}) {
  const { run, error, busy } = useAction();
  const [saved, save] = useState(false);
  const reference = `L${row.line} · `;
  return (
    <article style={{ overflowWrap: "anywhere" }}>
      <small>
        {row.kind} · Line {row.line}
        {row.due && ` · ${row.due}`}
      </small>
      <p>{row.source}</p>
      {review.editable &&
        (saved ? (
          <output>Obligation added</output>
        ) : (
          <details>
            <summary>Review as an obligation</summary>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                void run(async () => {
                  await api(`documents/${id}/task`, {
                    ...data,
                    title: reference + data.title,
                  });
                  save(true);
                  if (refresh) await refresh();
                  else location.reload();
                });
              }}
            >
              <VStack gap={2}>
                <Input
                  label="Obligation"
                  name="title"
                  defaultValue={row.source.slice(0, 200 - reference.length)}
                  maxLength={200 - reference.length}
                  required
                />
                <Input
                  label="Due date"
                  name="due"
                  type="date"
                  defaultValue={row.due}
                  required
                />
                <Input
                  label="Workspace member email"
                  name="assigned"
                  type="email"
                  defaultValue={review.email}
                  required
                />
                <button className="secondary" type="submit" disabled={busy}>
                  Add reviewed obligation
                </button>
              </VStack>
            </form>
          </details>
        ))}
      {error}
    </article>
  );
}

export function Intelligence({
  doc,
  refresh,
}: {
  doc: RecordView;
  refresh?: () => Promise<void>;
}) {
  const path = `intelligence/${doc.id}`;
  const { run, busy, error } = useAction();
  const [review, show] = useState<Review>();
  const [matches, search] = useState<Source[]>();
  const [diff, compare] = useState<{
    added: Source[];
    removed: Source[];
    revision: number;
  }>();
  const [findings, report] = useState<Source[]>();
  const [action, change] = useState("summary");
  const [query, ask] = useState("");
  const revisions = doc.versions.filter((v) => v.revision < doc.revision);
  if (doc.legacy) return null;
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && !review)
          void run(async () =>
            show(await api<Review>(path, { mode: "review" })),
          );
      }}
    >
      <summary>Review clauses and dates</summary>
      <VStack gap={3}>
        {review && (
          <>
            <p>
              Source lines refer to the prepared document text. Imported page
              images are excluded.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const query = new FormData(e.currentTarget).get("text");
                void run(async () =>
                  search(await api<Source[]>(path, { mode: "search", query })),
                );
              }}
            >
              <Input
                label="Find words in this document"
                name="text"
                maxLength={200}
                required
              />
              <button className="secondary" type="submit" disabled={busy}>
                Find clauses
              </button>
            </form>
            {matches && (
              <Sources rows={matches} title="Matching lines (up to 50)" />
            )}
            {revisions.length > 0 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const revision = Number(
                    new FormData(e.currentTarget).get("revision"),
                  );
                  void run(async () =>
                    compare({
                      ...(await api<{ added: Source[]; removed: Source[] }>(
                        path,
                        { mode: "compare", revision },
                      )),
                      revision,
                    }),
                  );
                }}
              >
                <label className="input">
                  Earlier version
                  <select name="revision">
                    {revisions.map((v) => (
                      <option key={v.revision} value={v.revision}>
                        Version {v.revision}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="secondary" type="submit" disabled={busy}>
                  Compare with version {doc.revision}
                </button>
              </form>
            )}
            {diff && (
              <>
                <p>
                  Showing up to 50 changed lines per version. Reordering is
                  ignored.
                </p>
                <Sources
                  title={`Added in version ${doc.revision}`}
                  rows={diff.added}
                />
                <Sources
                  title={`Removed from version ${diff.revision}`}
                  rows={diff.removed}
                />
              </>
            )}
            <h4>Possible obligations and dates · {review.total}</h4>
            <p>
              {review.total
                ? "Confirm the wording and date before adding a task."
                : "No matching dates or obligation phrases found."}
              {review.total > 30 && " Showing the first 30."}
            </p>
            {review.candidates.map((r) => (
              <Accept
                key={`${r.line}:${r.due}`}
                row={r}
                review={review}
                id={doc.id}
                refresh={refresh}
              />
            ))}
            {review.provider && (
              <details>
                <summary>Optional model review</summary>
                <VStack gap={3}>
                  <Select
                    label="Review type"
                    value={action}
                    onChange={(v) => {
                      change(v);
                      report(undefined);
                    }}
                    options={[
                      ["summary", "Summarise"],
                      ["risks", "Flag clauses to review"],
                      ["explain", "Explain a clause"],
                      ["drafting", "Suggest wording"],
                      ["related", "Search by meaning"],
                    ]}
                  />
                  <Input
                    label="Topic or line number"
                    maxLength={300}
                    value={query}
                    onChange={(e) => {
                      ask(e.target.value);
                      report(undefined);
                    }}
                  />
                  <p style={{ overflowWrap: "anywhere" }}>
                    This sends the prepared document text and your query to{" "}
                    {review.provider.name} at {review.provider.url}. Check every
                    finding against the original.
                  </p>
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !confirm(
                          `Allow this one request to send the document text and query to ${review.provider?.url}?`,
                        )
                      )
                        return;
                      report(undefined);
                      void run(async () =>
                        report(
                          await api<Source[]>(path, {
                            mode: "model",
                            action,
                            query,
                            consent: true,
                            fingerprint: review.fingerprint,
                          }),
                        ),
                      );
                    }}
                  >
                    Send for review
                  </button>
                  {findings && (
                    <Sources rows={findings} title="Model suggestions" />
                  )}
                </VStack>
              </details>
            )}
          </>
        )}
        {busy && <p role="status">Reviewing…</p>}
        {error}
      </VStack>
    </details>
  );
}
