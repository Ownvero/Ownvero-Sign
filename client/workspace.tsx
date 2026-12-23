import { IntelligenceWorkspace } from "./intelligence";
import { Portfolio } from "./portfolio";
import { Policies } from "./policies";
import { Intake } from "./lifecycle";
import { NextActions, Starter, Welcome } from "./start";
import { Security } from "./security";
import { AgreementCalendar } from "./calendar";
import { noticeStart } from "../shared/calendar";
import { LinkSSO } from "./oidc";
import { Mailboxes } from "./mailboxes";
import { useState, useEffect } from "react";
import {
  ShieldCheck,
  ArrowUpRight,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Download,
  FileText,
  Plus,
  Trash2,
  BookOpen,
  Mail,
  Clock3,
} from "lucide-react";
import { VStack } from "@astryxdesign/core/Stack";
import {
  api,
  date,
  go,
  Empty,
  Input,
  Select,
  Primary,
  StatusLabel,
  useAction,
  type ViewProps,
} from "./ui";
import { templates } from "./templates";
import {
  amount,
  cents,
  draftSchema,
  type Dashboard,
  type Entry,
  type Summary,
} from "../shared/model";
export function Timeline({
  events,
  open,
}: {
  events: Entry[];
  open?: (id: string) => void;
}) {
  return (
    <ol className="events">
      {events.map((e) => (
        <li key={e.hash}>
          <time title={e.at}>
            {date(e.at)} ·{" "}
            {new Date(e.at).toLocaleTimeString("en-GB", {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
          <b>{e.event}</b>
          {open && (
            <button type="button" className="text" onClick={() => open(e.id)}>
              {e.title}
            </button>
          )}
          <small>{e.actor}</small>
          {[
            "Comment",
            "Declined",
            "Assigned",
            "Saved",
            "Task completed",
          ].includes(e.event) && <p>{e.detail}</p>}
        </li>
      ))}
      {!events.length && (
        <Empty>Activity will appear here as your team works.</Empty>
      )}
    </ol>
  );
}
function csv(docs: Summary[]) {
  const escapeCSV = (s: string) =>
    '"' + (/^[\s=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"';
  const lines = [
    [
      "Title",
      "Status",
      "Owner",
      "Counterparty",
      "Currency",
      "Value",
      "Effective",
      "End",
      "Notice days",
      "Notes",
    ],
    ...docs.map((d) => [
      d.title,
      d.status,
      d.owner,
      d.terms.counterparty,
      d.terms.currency,
      d.terms.value,
      d.terms.effective,
      d.terms.end,
      String(d.terms.notice),
      d.terms.metadata,
    ]),
  ];
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(
    new Blob([lines.map((row) => row.map(escapeCSV).join(",")).join("\r\n")], {
      type: "text/csv",
    }),
  );
  anchor.download = "ownvero_sign.csv";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
export function Workspace({
  data,
  section,
  start,
  refresh,
  open,
}: ViewProps & { section: string }) {
  const { documents, assets, user, tasks } = data,
    editable = user.role !== "viewer",
    home = section === "Home";
  const [guide, prepare] = useState<number>(),
    [query, set] = useState(""),
    [filter, apply] = useState("All statuses"),
    [found, list] = useState(documents),
    [showCalendar, setCalendar] = useState(false),
    [archive, scope] = useState("All agreements"),
    [calendar, month] = useState("");
  const { error, busy, run } = useAction();
  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      if (!query) list(documents);
      else
        void run(async () => {
          const state = await api<Dashboard>(
            "workspace?q=" + encodeURIComponent(query),
          );
          if (active) list(state.documents);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query, documents, run]);
  const shown = (home ? documents : found)
    .filter((d) =>
      section === "Agreements"
        ? d.status === "Completed" &&
          (archive === "All agreements" ||
            (archive === "Archived" ? !!d.archived : !d.archived))
        : section === "Approvals"
          ? ["In review", "Approved"].includes(d.status)
          : filter === "All statuses" || d.status === filter,
    )
    .filter((d) => !calendar || d.terms.end.startsWith(calendar));
  const count = (s: string) => documents.filter((d) => d.status === s).length;
  const completed = documents.filter((d) => d.status === "Completed");
  const due = completed
    .filter((d) => d.terms.end && !d.archived)
    .map((d) => ({
      id: d.id,
      doc: d.id,
      title: `${d.title} · ${d.terms.notice ? "Notice deadline" : "Expiry"}`,
      due: noticeStart(d.terms) || d.terms.end,
    }));
  const upcoming = [...due, ...tasks.filter((t) => !t.done)].sort((a, b) =>
    a.due.localeCompare(b.due),
  );
  const remove = (id: string) =>
    void run(async () => {
      if (confirm("Remove this saved item?")) {
        await api("assets/" + id + "/remove", {});
        await refresh();
      }
    });
  const docs = home ? shown.slice(0, 6) : shown;
  if (section === "Calendar")
    return <AgreementCalendar data={data} open={open} />;
  if (section === "Intelligence")
    return <IntelligenceWorkspace data={data} open={open} />;
  if (section === "Integrations")
    return (
      <VStack gap={5}>
        <h2>Business mail</h2>
        <p>
          {data.smtp
            ? "Sending is configured. Check delivery history on each document. Provider acceptance does not confirm inbox delivery."
            : "Send by manual handoff or connect an authorised mailbox. An administrator can also configure SMTP on the server."}
        </p>
        {user.role === "owner" ? (
          <Mailboxes refresh={refresh} />
        ) : (
          <p>Only workspace owners can change the shared mailbox.</p>
        )}
        <h2>Sign-in</h2>
        <LinkSSO />
        <h2>Service access</h2>
        <p>
          Service keys allow a connected application to read records or create
          drafts. They cannot approve or sign documents.
        </p>
        {user.role === "owner" ? (
          <button type="button" className="text" onClick={() => go("Settings")}>
            Manage keys in Settings <ArrowRight />
          </button>
        ) : (
          <p>Contact your workspace owner to manage service keys.</p>
        )}
      </VStack>
    );
  if (section === "Reports") {
    const active = documents.filter((d) => d.status === "In progress");
    const today = new Date().toISOString().slice(0, 10);
    const sent = documents.filter((d) => d.sent && d.created);
    const median = (values: number[]) => {
      const sorted = values.sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length
        ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2
        : null;
    };
    const preparation = median(
      sent.map((d) => Date.parse(d.sent!) - Date.parse(d.created!)),
    );
    return (
      <VStack gap={5}>
        <header className="line">
          <h2>Agreement activity</h2>
          {!!documents.length && (
            <button
              className="secondary"
              type="button"
              onClick={() => csv(documents)}
            >
              <Download />
              Export CSV
            </button>
          )}
        </header>
        {!documents.length ? (
          <Empty>Your first document will appear here.</Empty>
        ) : (
          <>
            <section className="metrics">
              <article>
                <small>Out for signature</small>
                <b>{active.length}</b>
              </article>
              <article>
                <small>Completed</small>
                <b>{completed.length}</b>
              </article>
              <article>
                <small>Overdue tasks</small>
                <b>{tasks.filter((t) => !t.done && t.due < today).length}</b>
              </article>
              <article>
                <small>Median preparation</small>
                <b>
                  {preparation === null
                    ? "—"
                    : preparation < 120000
                      ? Math.round(preparation / 1000) + " s"
                      : Math.round(preparation / 60000) + " min"}
                </b>
              </article>
            </section>
            <p>
              Preparation runs from creation to dispatch, including time spent
              waiting for approvals. Based on {sent.length} sent{" "}
              {sent.length === 1 ? "document" : "documents"}.
            </p>
            <h2>Signed value</h2>
            {!completed.length ? (
              <Empty>Complete an agreement to report its value.</Empty>
            ) : (
              [...new Set(completed.map((d) => d.terms.currency))].map((c) => {
                const group = completed.filter((d) => d.terms.currency === c);
                return (
                  <article className="row" key={c}>
                    <strong>{c}</strong>
                    <small>
                      {group.length} signed ·{" "}
                      {group.filter((d) => !d.terms.value).length} missing value
                    </small>
                    <b>
                      {amount(
                        group.reduce((n, d) => n + cents(d.terms.value, c), 0n),
                        c,
                      )}
                    </b>
                  </article>
                );
              })
            )}
            <h2>Open deadlines</h2>
            {upcoming.length ? (
              upcoming.slice(0, 20).map((item) => (
                <button
                  key={item.id}
                  className="row"
                  type="button"
                  onClick={() => open(item.doc)}
                >
                  {item.title}
                  <small>{date(item.due)}</small>
                </button>
              ))
            ) : (
              <Empty>No deadlines to show.</Empty>
            )}
          </>
        )}
      </VStack>
    );
  }
  if (section === "Activity")
    return <Timeline events={data.events} open={open} />;
  if (section === "Contacts")
    return (
      <VStack gap={6}>
        {editable && (
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget;
              void run(async () => {
                await api("assets", {
                  kind: "contact",
                  ...Object.fromEntries(new FormData(f)),
                });
                f.reset();
                await refresh();
              });
            }}
          >
            <Input label="Contact name" name="name" required />
            <Input label="Email address" name="data" type="email" required />
            <Primary submit label="Add contact" icon={<Plus />} />
          </form>
        )}
        {error}
        {assets
          .filter((a) => a.kind === "contact")
          .map((c) => (
            <article className="row" key={c.id}>
              <strong className="avatar">{c.name[0]}</strong>
              <b>{c.name}</b>
              <small>{c.data}</small>
              {editable && (
                <button
                  type="button"
                  title="Remove contact"
                  className="icon"
                  onClick={() => remove(c.id)}
                >
                  <Trash2 />
                </button>
              )}
            </article>
          ))}
        {!assets.some((a) => a.kind === "contact") && (
          <Empty>Save a contact to reuse them in the studio.</Empty>
        )}
      </VStack>
    );
  const guided =
    guide !== undefined && editable ? (
      <Starter
        initial={guide}
        data={data}
        open={open}
        close={() => prepare(undefined)}
      />
    ) : null;
  const shelf = (
    <section className="shelf">
      {(home ? templates.slice(0, 3) : templates).map((d, i) => (
        <button
          type="button"
          className="sample"
          key={d.title}
          onClick={() => prepare(i)}
          disabled={!editable}
        >
          <article data-colour={i % 3}>
            <section>
              <b>{d.header}</b>
              <strong>{d.title}</strong>
              <i />
              <i />
              <i />
              <i />
              <em>Agreed</em>
            </section>
          </article>
          <footer>
            {d.title}
            <ArrowUpRight />
          </footer>
        </button>
      ))}
    </section>
  );
  if (section === "Templates")
    return (
      <VStack gap={5}>
        <p>
          Editable starting points for your own review. Replace the variables
          and check the terms before sending.
        </p>
        {guided}
        {shelf}
        <h2>Workspace library</h2>
        {error}
        {assets
          .filter((a) => ["template", "clause"].includes(a.kind))
          .map((t) => (
            <article className="row" key={t.id}>
              <BookOpen />
              <button
                type="button"
                disabled={!editable}
                onClick={() =>
                  start(
                    t.kind === "template"
                      ? JSON.parse(t.data)
                      : draftSchema.parse({ title: t.name, body: t.data }),
                  )
                }
              >
                {t.name}
              </button>
              <small>{t.kind}</small>
              {editable && (
                <button
                  type="button"
                  className="icon"
                  title="Remove"
                  onClick={() => remove(t.id)}
                >
                  <Trash2 />
                </button>
              )}
            </article>
          ))}
        {!assets.some((a) => ["template", "clause"].includes(a.kind)) && (
          <Empty>Save templates or clauses in the document studio.</Empty>
        )}
      </VStack>
    );
  if (home && editable && !documents.length)
    return (
      <VStack gap={6}>
        {guided}
        <Welcome
          data={data}
          guide={() => prepare(0)}
          blank={() => start(draftSchema.parse({ title: "Untitled document" }))}
        />
        <section>
          <header className="line">
            <h2>Start from a template</h2>
            <button
              type="button"
              className="text"
              onClick={() => go("Templates")}
            >
              All templates <ArrowRight />
            </button>
          </header>
          {shelf}
        </section>
        <section className="private-note">
          <ShieldCheck />
          <section>
            <b>
              {user.mfa ? "Two-step sign-in enabled" : "Protect your account"}
            </b>
            <p>
              {user.mfa
                ? "Keep your recovery codes somewhere safe."
                : "Add an authenticator before you start handling private documents."}
            </p>
          </section>
          <button className="text" type="button" onClick={() => go("Settings")}>
            Security settings <ArrowRight />
          </button>
        </section>
      </VStack>
    );
  const times = completed.filter((d) => d.sent && d.completed);
  const sent = documents.filter((d) => d.sent).length;
  return (
    <VStack gap={6}>
      {home && (
        <>
          <section className="metrics">
            {["Draft", "In review", "In progress", "Completed"].map((s, i) => (
              <button
                type="button"
                key={s}
                onClick={() => {
                  apply(filter === s ? "All statuses" : s);
                }}
                aria-pressed={filter === s}
              >
                <small>
                  {
                    [
                      "Drafts",
                      "Awaiting approval",
                      "Out for signature",
                      "Completed",
                    ][i]
                  }
                  <ArrowUpRight />
                </small>
                <b>{count(s)}</b>
              </button>
            ))}
          </section>
          {guided}
          {filter === "All statuses" && (
            <NextActions data={data} open={open} guide={() => prepare(0)} />
          )}
        </>
      )}
      {section === "Agreements" && (
        <section className="metrics">
          <article>
            <small>Signed value</small>
            {[...new Set(completed.map((d) => d.terms.currency))].map((c) => (
              <b key={c}>
                {c}{" "}
                {amount(
                  completed
                    .filter((d) => d.terms.currency === c)
                    .reduce((n, d) => n + cents(d.terms.value, c), 0n),
                  c,
                )}
              </b>
            ))}
            {!completed.length && "—"}
          </article>
          <article>
            <small>Completion rate</small>
            <b>{sent ? Math.round((times.length / sent) * 100) + "%" : "—"}</b>
          </article>
          <article>
            <small>Mean turnaround</small>
            <b>
              {times.length
                ? (
                    times.reduce(
                      (n, d) =>
                        n +
                        Date.parse(d.completed ?? "") -
                        Date.parse(d.sent ?? ""),
                      0,
                    ) /
                    times.length /
                    3600000
                  ).toFixed(1) + " h"
                : "—"}
            </b>
          </article>
        </section>
      )}
      {section === "Agreements" && (
        <section className="tabs" aria-label="Agreement view">
          <button
            type="button"
            aria-pressed={!showCalendar}
            onClick={() => setCalendar(false)}
          >
            List
          </button>
          <button
            type="button"
            aria-pressed={showCalendar}
            onClick={() => setCalendar(true)}
          >
            <CalendarDays /> Calendar
          </button>
        </section>
      )}
      {section === "Documents" && <Intake data={data} open={open} />}
      {section === "Approvals" && editable && (
        <Policies data={data} open={open} />
      )}
      {showCalendar ? (
        <AgreementCalendar data={data} open={open} />
      ) : (
        <>
          {home ? (
            <header className="line">
              <h2>{filter === "All statuses" ? "Recent documents" : filter}</h2>
              <button
                type="button"
                className="text"
                onClick={() => go("Documents")}
              >
                All documents <ArrowRight />
              </button>
            </header>
          ) : (
            <section className="inline">
              <Input
                label="Search"
                value={query}
                placeholder="Title, text or terms"
                onChange={(e) => set(e.target.value)}
              />
              {section === "Documents" && (
                <Select
                  label="Status"
                  value={filter}
                  onChange={apply}
                  options={[
                    "All statuses",
                    "Draft",
                    "Scheduled",
                    "In review",
                    "Approved",
                    "In progress",
                    "Completed",
                    "Declined",
                    "Voided",
                    "Expired",
                  ]}
                />
              )}
              {section === "Agreements" && (
                <Select
                  label="Repository"
                  value={archive}
                  onChange={scope}
                  options={["All agreements", "Active", "Archived"]}
                />
              )}
              {section === "Agreements" && (
                <Input
                  label="Expiry month"
                  type="month"
                  value={calendar}
                  onChange={(e) => month(e.target.value)}
                />
              )}
              <button
                type="button"
                className="secondary"
                onClick={() => csv(shown)}
              >
                <Download />
                Export CSV
              </button>
              {section === "Documents" && editable && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    const name = prompt("Save these filters as");
                    if (name)
                      void run(async () => {
                        await api("assets", {
                          kind: "view",
                          name,
                          data: JSON.stringify({ query, filter }),
                        });
                        await refresh();
                      });
                  }}
                >
                  Save view
                </button>
              )}
            </section>
          )}
          {section === "Documents" && (
            <section className="flex">
              {assets
                .filter((a) => a.kind === "view")
                .map((a) => (
                  <button
                    type="button"
                    className="secondary"
                    key={a.id}
                    onClick={() => {
                      const v = JSON.parse(a.data);
                      set(v.query);
                      apply(v.filter);
                    }}
                  >
                    {a.name}
                  </button>
                ))}
            </section>
          )}
          {error}
          {section === "Agreements" && editable && (
            <Portfolio
              docs={docs}
              refresh={refresh}
              key={JSON.stringify([
                query,
                archive,
                calendar,
                docs.map((d) => d.id),
              ])}
            />
          )}
          <section className="table">
            {docs.length ? (
              <>
                <header>
                  <small>Document</small>
                  <small>Status</small>
                  <small>
                    {section === "Agreements" ? "End date" : "Last updated"}
                  </small>
                  <small>Owner</small>
                </header>
                {docs.map((d) => (
                  <button type="button" key={d.id} onClick={() => open(d.id)}>
                    <section>
                      <FileText />
                      <section>
                        <b>{d.title}</b>
                        {d.archived && <small>Archived</small>}
                        {d.waiting.length > 0 && (
                          <small>Waiting for {d.waiting.join(", ")}</small>
                        )}
                      </section>
                    </section>
                    <StatusLabel value={d.status} />
                    <small>
                      {date(section === "Agreements" ? d.terms.end : d.updated)}
                    </small>
                    <small>{d.owner}</small>
                    <ChevronRight />
                  </button>
                ))}
              </>
            ) : (
              <Empty>
                {home && !documents.length
                  ? "Your first document will appear here."
                  : "No matching documents"}
              </Empty>
            )}
          </section>
          {section === "Agreements" && (
            <section>
              <header className="line">
                <h2>Upcoming deadlines</h2>
                <CalendarDays />
              </header>
              {upcoming.length ? (
                upcoming.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    className="row"
                    onClick={() => open(t.doc)}
                  >
                    <Clock3 />
                    {t.title}
                    <time>{date(t.due)}</time>
                  </button>
                ))
              ) : (
                <p>No open obligations or notice periods</p>
              )}
            </section>
          )}
        </>
      )}
    </VStack>
  );
}
export function SettingsPanel({ data, refresh }: ViewProps) {
  const { user, members, smtp } = data,
    { busy, run, error } = useAction();
  const [result, show] = useState(""),
    [role, set] = useState("viewer"),
    [scope, scopeTo] = useState("read");
  const update = (action: string, fields = {}) =>
    void run(async () => {
      const resp = await api<{ key?: string; secret?: string; qr?: string }>(
        "settings/" + action,
        fields,
      );
      show(resp.key || "Changes saved");
      await refresh();
    });
  return (
    <section className="settings">
      <VStack gap={5}>
        <h2>{user.workspace}</h2>
        {members.map((m) => (
          <article className="row" key={m.id}>
            <b>{m.name}</b>
            <small>{m.email}</small>
            {user.role === "owner" && m.role !== "owner" ? (
              <Select
                label={"Access for " + m.name}
                options={["editor", "viewer", "suspended"]}
                value={m.suspended ? "suspended" : m.role}
                onChange={(access) => {
                  if (
                    !busy &&
                    confirm(
                      "Change " +
                        m.email +
                        " to " +
                        access +
                        "? This signs them out. Removing editing access also closes their public forms and discussion links. Existing personal signing links are separate.",
                    )
                  )
                    update("member", { member: m.id, access });
                }}
              />
            ) : (
              <small>{m.role}</small>
            )}
          </article>
        ))}
        {user.role === "owner" && (
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              update("invite", {
                role,
                email: new FormData(e.currentTarget).get("email"),
              });
            }}
          >
            <Input label="Email" name="email" type="email" required />
            <Select
              label="Access"
              options={["viewer", "editor"]}
              value={role}
              onChange={set}
            />
            <Primary submit label="Create invite" busy={busy} />
          </form>
        )}
        <p>Share invitation codes privately. They expire after 48 hours.</p>
        {data.memberEvents.length > 0 && (
          <details>
            <summary>Recent access changes</summary>
            {data.memberEvents.map((e) => (
              <p key={e.seq}>
                {date(e.at)} · {e.actor} changed {e.subject} to {e.access}
              </p>
            ))}
          </details>
        )}
        {error}
        {result && (
          <section className="flex">
            <output>{result}</output>
            <button type="button" className="text" onClick={() => show("")}>
              Dismiss
            </button>
          </section>
        )}
        <Security data={data} refresh={refresh} />
        {user.role === "owner" && (
          <details>
            <summary>Transfer workspace ownership</summary>
            <p>
              Choose an active editor. Both accounts need two-step sign-in. You
              become an editor. Both accounts will sign out and lose their
              service keys. Pending invitations will close.
            </p>
            {user.mfa &&
            members.some(
              (m) => m.role === "editor" && !m.suspended && m.mfa,
            ) ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = Object.fromEntries(
                    new FormData(e.currentTarget),
                  );
                  if (
                    confirm(
                      "Transfer ownership and revoke both accounts’ sessions and keys?",
                    )
                  )
                    update("transfer", fields);
                }}
              >
                <VStack gap={3}>
                  <label className="input">
                    New owner
                    <select name="member" required defaultValue="">
                      <option disabled value="">
                        Select an editor
                      </option>
                      {members
                        .filter(
                          (m) => m.role === "editor" && !m.suspended && m.mfa,
                        )
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} · {m.email}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Input
                    name="password"
                    label="Your current password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                  <Input
                    name="code"
                    label="Your authenticator code"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    autoComplete="one-time-code"
                    required
                  />
                  <Primary label="Confirm transfer" submit busy={busy} />
                </VStack>
              </form>
            ) : (
              <p>
                Enable two-step sign-in for both people before transferring
                ownership.
              </p>
            )}
          </details>
        )}
        <button
          type="button"
          className="text"
          disabled={busy}
          onClick={() => update("revoke")}
        >
          Sign out other sessions
        </button>
        <LinkSSO />
        <h2>
          <Mail /> Delivery
        </h2>
        <p>
          {smtp
            ? "Email configured. Open a document to see delivery attempts."
            : "Manual delivery. Copy individual links after sending. Configure SMTP_URL and MAIL_FROM on the server for email delivery."}
        </p>
        {user.role === "owner" && (
          <>
            <Mailboxes refresh={refresh} />
            <h2>Service keys</h2>
            <section className="inline">
              <Select
                label="Scope"
                value={scope}
                onChange={scopeTo}
                options={[
                  ["status", "Check a document status"],
                  ["read", "Read records"],
                  ["draft", "Read and create drafts"],
                ]}
              />
              <button
                type="button"
                className="secondary"
                onClick={() => update("key", { scope })}
              >
                Generate key
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  if (confirm("Revoke your service keys?"))
                    update("revoke-keys");
                }}
              >
                Revoke all keys
              </button>
            </section>
          </>
        )}
      </VStack>
    </section>
  );
}
