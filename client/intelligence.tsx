import { useState, useEffect, useCallback } from "react";
import type { analyse, Rule } from "../server/analysis";
import type { Playbook } from "../server/intelligence";
import { VStack, HStack } from "@astryxdesign/core/Stack";
import type { RecordView, Summary } from "../shared/model";
import {
  api,
  Empty,
  Input,
  Select,
  Primary,
  useAction,
  type ViewProps,
} from "./ui";

type Source = { source: string; line: number; text?: string };
type Candidate = Source & { due: string; kind: string };
type Endpoint = { url: string; name: string } | null;
type Review = {
  analysis: ReturnType<typeof analyse>;
  playbook: Playbook;
  revision: number;
  source: Source[];
  embeddings: Endpoint;
  candidates: Candidate[];
  total: number;
  email: string;
  editable: boolean;
  fingerprint: string;
  provider: Endpoint;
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
            <Question review={review} path={path} />
            <Highlights review={review} />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const query = new FormData(e.currentTarget).get("text");
                void run(async () =>
                  search(
                    await api<Source[]>(path, {
                      mode: "search",
                      query,
                      fingerprint: review.fingerprint,
                    }),
                  ),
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
                        {
                          mode: "compare",
                          revision,
                          fingerprint: review.fingerprint,
                        },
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
            <OptionalReview review={review} path={path} />
          </>
        )}
        {busy && <p role="status">Reviewing…</p>}
        {error}
      </VStack>
    </details>
  );
}

type ReviewProps = { review: Review; path: string };
function Question({ review, path }: ReviewProps) {
  const { run, busy, error } = useAction();
  const [matches, show] = useState<Source[]>();
  return (
    <VStack gap={3}>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          const query = new FormData(e.currentTarget).get("question");
          void run(async () => {
            show(undefined);
            show(
              await api<Source[]>(path, {
                mode: "ask",
                query,
                fingerprint: review.fingerprint,
              }),
            );
          });
        }}
      >
        <Input
          label="Ask about this document"
          name="question"
          placeholder="How much notice is required?"
          required
          maxLength={200}
          readOnly={busy}
          onChange={() => show(undefined)}
        />
        <Primary label="Find passages" submit busy={busy} />
      </form>
      {error}
      {matches && (
        <section aria-live="polite">
          {matches.length ? (
            <>
              <h3>Closest passages · Version {review.revision}</h3>
              <ol className="events">
                {matches.map((r) => (
                  <li key={r.line}>
                    <small>Line {r.line}</small>
                    {r.source}
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p>
              No close match in the prepared text. Try a shorter phrase or check
              the document.
            </p>
          )}
        </section>
      )}
    </VStack>
  );
}
function Findings({
  title,
  rows,
  expanded = false,
}: {
  title: string;
  rows: Review["analysis"]["terms"];
  expanded?: boolean;
}) {
  return (
    <details open={expanded}>
      <summary>
        {title} · {rows.length}
      </summary>
      {rows.length ? (
        <ol className="events">
          {rows.map((r) => (
            <li key={r.line + "-" + r.kind + "-" + r.value}>
              <HStack gap={2} wrap="wrap" vAlign="center">
                <b>{r.kind}</b>
                {r.value}
                <small>Line {r.line}</small>
              </HStack>
              <p>{r.source}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p>No matches found in the prepared text.</p>
      )}
    </details>
  );
}
function Highlights({ review }: { review: Review }) {
  const { terms, clauses, risks, missing, checks, truncated } = review.analysis;
  return (
    <VStack gap={2}>
      <Findings
        title="Dates, notice and financial terms"
        rows={terms}
        expanded={terms.length > 0 && terms.length <= 5}
      />
      <Findings
        title="Wording to check"
        rows={risks}
        expanded={risks.length > 0}
      />
      <Findings title="Key clauses" rows={clauses} />
      {!!missing.length && (
        <details>
          <summary>Topics without a text match · {missing.length}</summary>
          <p>{missing.join(" · ")}</p>
          <p>These topics may be optional or use different wording.</p>
        </details>
      )}
      {!!checks.length && (
        <details open>
          <summary>
            Playbook v{review.playbook.version} ·{" "}
            {checks.filter((c) => c.attention).length} to check
          </summary>
          <ol className="events">
            {checks.map(({ rule, match, attention }) => (
              <li key={rule.label}>
                <b>
                  {rule.label} ·{" "}
                  {attention
                    ? "Check wording"
                    : match
                      ? "Exact match"
                      : "Phrase absent"}
                </b>
                {match ? (
                  <p>
                    Line {match.line} · {match.source}
                  </p>
                ) : (
                  <p>
                    {rule.kind === "require"
                      ? "Expected a complete line matching"
                      : "Looked for"}{" "}
                    “{rule.wording}”
                    {rule.alternative && <> or “{rule.alternative}”</>}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      {truncated && <p>Showing up to 30 results per group.</p>}
    </VStack>
  );
}

function OptionalReview({ review, path }: ReviewProps) {
  const { provider, embeddings, source } = review;
  const [action, change] = useState(provider ? "summary" : "semantic");
  const [query, ask] = useState("");
  const [first, setFirst] = useState(String(source[0]?.line || 1));
  const [last, setLast] = useState(
    String(source[Math.min(source.length - 1, 9)]?.line || 1),
  );
  const [result, report] = useState<Source[]>();
  const { busy, run, error } = useAction();
  const semantic = action === "semantic";
  const target = semantic ? embeddings : provider;
  if (!target || !source.length) return null;
  const selected = source.filter(
    (r) => r.line >= Number(first) && r.line <= Number(last),
  );
  const actions: [string, string][] = provider
    ? [
        ["summary", "Summarise"],
        ["risks", "Flag clauses to review"],
        ["explain", "Explain a clause"],
        ["drafting", "Draft alternative wording"],
        ["related", "Look for related clauses"],
      ]
    : [];
  if (embeddings)
    actions.push(["semantic", "Match by meaning with embeddings"]);
  return (
    <details>
      <summary>Optional model review</summary>
      <form
        onChange={() => report(undefined)}
        onSubmit={(e) => {
          e.preventDefault();
          if (
            !confirm(
              "Allow one request sending only the displayed lines and topic to " +
                target.name +
                " at " +
                target.url +
                "?",
            )
          )
            return;
          const selection = { first: Number(first), last: Number(last) };
          const extra = semantic
            ? { mode: "semantic" }
            : { mode: "model", action };
          void run(async () => {
            report(undefined);
            report(
              await api<Source[]>(path, {
                ...extra,
                query,
                selection,
                consent: true,
                fingerprint: review.fingerprint,
              }),
            );
          });
        }}
      >
        <fieldset disabled={busy}>
          <VStack gap={3}>
            <Select
              label="Review type"
              value={action}
              onChange={change}
              options={actions}
            />
            <Input
              label="Topic or drafting instructions"
              value={query}
              maxLength={300}
              required={semantic}
              onChange={(e) => ask(e.target.value)}
            />
            <section className="inline">
              <Input
                label="First line"
                type="number"
                min={1}
                max={source.at(-1)?.line}
                value={first}
                required
                onChange={(e) => setFirst(e.target.value)}
              />
              <Input
                label="Last line"
                type="number"
                min={Number(first)}
                max={source.at(-1)?.line}
                value={last}
                required
                onChange={(e) => setLast(e.target.value)}
              />
            </section>
            <p>
              Review what will be sent to {target.name} at {target.url}. Check
              every suggestion against the original before use.
            </p>
            <Sources title="Selected lines" rows={selected} />
            <Primary
              submit
              busy={busy}
              disabled={!selected.length}
              label="Send for review"
            />
          </VStack>
        </fieldset>
      </form>
      {error}
      {result && (
        <Sources
          title={semantic ? "Related passages" : "Model suggestions"}
          rows={result}
        />
      )}
    </details>
  );
}

function PlaybookEditor({ saved }: { saved: (version: number) => void }) {
  const { run, error, busy } = useAction();
  const [book, setBook] = useState<Playbook>();
  const [kind, change] = useState<Rule["kind"]>("require");
  const load = () =>
    void run(async () => setBook(await api<Playbook>("intelligence/playbook")));
  const save = (rules: Rule[], form?: HTMLFormElement) =>
    void run(async () => {
      const next = await api<Playbook>("intelligence/playbook", {
        version: book?.version,
        rules,
      });
      setBook(next);
      form?.reset();
      change("require");
      saved(next.version);
    });
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !book) load();
      }}
    >
      <summary>Manage the workspace playbook</summary>
      <VStack gap={3}>
        {busy && <p role="status">Updating playbook…</p>}
        {error}
        {error && (
          <button type="button" className="text" onClick={load}>
            Reload rules
          </button>
        )}
        {book && (
          <>
            <p>
              Version {book.version} · Apply advisory checks to every document
              in this workspace. Your team can read all rules and approved
              wording.
            </p>
            {!!book.rules.length && (
              <ol className="events">
                {book.rules.map((r, i) => (
                  <li key={r.label}>
                    <b>
                      {r.label} ·{" "}
                      {r.kind === "require"
                        ? "Require exact line"
                        : "Flag phrase"}
                    </b>
                    <p>{r.wording}</p>
                    {r.alternative && <p>Alternative · {r.alternative}</p>}
                    <button
                      type="button"
                      className="text"
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm("Remove this rule from all future reviews?")
                        )
                          save(book.rules.filter((_, index) => index !== i));
                      }}
                    >
                      Remove rule
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {book.rules.length < 20 ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget,
                    values = new FormData(f);
                  if (!confirm("Publish this check to the whole workspace?"))
                    return;
                  save(
                    [
                      ...book.rules,
                      {
                        kind,
                        label: String(values.get("label")),
                        wording: String(values.get("wording")),
                        alternative: String(values.get("alternative") || ""),
                      },
                    ],
                    f,
                  );
                }}
              >
                <VStack gap={3}>
                  <Input
                    label="Rule name"
                    name="label"
                    maxLength={80}
                    required
                  />
                  <Select
                    label="Check"
                    options={[
                      ["require", "Require an exact line"],
                      ["flag", "Flag a phrase, ignoring case"],
                    ]}
                    value={kind}
                    onChange={(s) => change(s as Rule["kind"])}
                  />
                  <Input
                    label={
                      kind === "require" ? "Approved line" : "Phrase to flag"
                    }
                    name="wording"
                    required
                    maxLength={1500}
                  />
                  {kind === "require" && (
                    <Input
                      label="Approved alternative (optional)"
                      name="alternative"
                      maxLength={1500}
                    />
                  )}
                  <Primary label="Publish rule" submit disabled={busy} />
                </VStack>
              </form>
            ) : (
              <p>The playbook holds up to 20 rules.</p>
            )}
          </>
        )}
      </VStack>
    </details>
  );
}

function CompareDocuments({
  review,
  path,
  others,
}: ReviewProps & { others: Summary[] }) {
  const { busy, error, run } = useAction();
  const [id, choose] = useState(others[0]?.id);
  const [diff, show] = useState<{
    added: Source[];
    removed: Source[];
    truncated: boolean;
  }>();
  const other = others.find((d) => d.id === id);
  if (!others.length) return null;
  return (
    <details>
      <summary>Compare with another document</summary>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (!other) return;
          void run(async () => {
            show(undefined);
            show(
              await api<NonNullable<typeof diff>>(path, {
                mode: "contrast",
                fingerprint: review.fingerprint,
                id,
                revision: other.revision,
              }),
            );
          });
        }}
      >
        <label className="input">
          Compare against
          <select
            disabled={busy}
            value={id}
            onChange={(e) => {
              choose(e.target.value);
              show(undefined);
            }}
          >
            {others.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title} · v{row.revision}
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" type="submit" disabled={busy || !other}>
          Compare text
        </button>
      </form>
      {error}
      {diff && other && (
        <>
          <p>
            Compares complete lines and ignores reordering.{" "}
            {diff.truncated && "Showing the first 50 differences per document."}
          </p>
          <Sources
            rows={diff.added}
            title={"Only in this document · v" + review.revision}
          />
          <Sources
            rows={diff.removed}
            title={"Only in " + other.title + " · v" + other.revision}
          />
        </>
      )}
    </details>
  );
}

function WorkspaceReview({ id, others }: { id: string; others: Summary[] }) {
  const path = "intelligence/" + id;
  const { busy, error, run } = useAction();
  const [review, show] = useState<Review>();
  const load = useCallback(
    () =>
      void run(async () => show(await api<Review>(path, { mode: "review" }))),
    [run, path],
  );
  useEffect(load, [load]);
  return (
    <VStack gap={4}>
      {busy && <p role="status">Reviewing document…</p>}
      {error}
      {error && (
        <button className="text" type="button" onClick={load}>
          Try again
        </button>
      )}
      {review && (
        <>
          <small>
            Version {review.revision} · Prepared text only. Page images and
            attachments are excluded. Check suggestions against the agreement.
          </small>
          {!!review.analysis.count ? (
            <>
              <Question path={path} review={review} />
              <Highlights review={review} />
              <details>
                <summary>
                  Possible obligations and dates · {review.total}
                </summary>
                <p>
                  Open the document to review and assign obligations.{" "}
                  {review.total > 30 && "Showing the first 30."}
                </p>
                <ol className="events">
                  {review.candidates.map((r) => (
                    <li key={r.line + "-" + r.due}>
                      <b>
                        {r.kind} {r.due}
                      </b>
                      <p>
                        Line {r.line} · {r.source}
                      </p>
                    </li>
                  ))}
                </ol>
              </details>
              <CompareDocuments review={review} path={path} others={others} />
              <OptionalReview review={review} path={path} />
            </>
          ) : (
            <Empty>
              No prepared text to review. Add document text or select another
              document.
            </Empty>
          )}
        </>
      )}
    </VStack>
  );
}
export function IntelligenceWorkspace({
  data,
  open,
}: Pick<ViewProps, "data" | "open">) {
  const [selected, choose] = useState(data.documents[0]?.id);
  const [version, saved] = useState(0);
  const current =
    data.documents.find((d) => d.id === selected) ?? data.documents[0];
  return (
    <VStack gap={5} style={{ overflowWrap: "anywhere" }}>
      {current ? (
        <>
          <section className="inline">
            <Select
              label="Document to review"
              options={data.documents.map((d) => [
                d.id,
                d.title + " · " + d.status,
              ])}
              value={current.id}
              onChange={choose}
            />
            <button
              className="secondary"
              type="button"
              onClick={() => open(current.id)}
            >
              Open document
            </button>
          </section>
          <WorkspaceReview
            key={current.id + ":" + current.revision + ":" + version}
            id={current.id}
            others={data.documents.filter((d) => d.id !== current.id)}
          />
        </>
      ) : (
        <Empty>
          Create a document to find obligations, check clauses and ask
          questions.
        </Empty>
      )}
      {data.user.role === "owner" && <PlaybookEditor saved={saved} />}
    </VStack>
  );
}
