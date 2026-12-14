import { Payment } from "./payment";
import { currencies, precision } from "../shared/model";
import { ChangeDraft } from "./portfolio";
import { Verify } from "./verify";
import { Intelligence } from "./intelligence";
import { useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import {
  ArrowLeft,
  Copy,
  Download,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";
import { privateDelivery, type Terms } from "../shared/model";
import {
  api,
  request,
  go,
  date,
  Input,
  Select,
  Primary,
  StatusLabel,
  useAction,
  type DocumentProps,
} from "./ui";
import { Timeline } from "./workspace";
import { Pages } from "./pages";
import { sha256 } from "./download";
import { Originals } from "./imports";
export function TermsForm({
  terms,
  update,
}: {
  terms: Terms;
  update: (v: Terms) => void;
}) {
  return (
    <section className="formgrid">
      {(
        [
          ["counterparty", "Counterparty"],
          ["kind", "Contract type"],
          ["department", "Department"],
          ["effective", "Effective date"],
          ["end", "End date"],
          ["value", "Contract value"],
          ["notice", "Notice days"],
          ["metadata", "Notes and metadata"],
        ] as const
      ).map(([field, label]) => (
        <Input
          key={field}
          label={label}
          type={
            ["end", "effective"].includes(field)
              ? "date"
              : ["value", "notice"].includes(field)
                ? "number"
                : "text"
          }
          min={0}
          step={
            field === "value" ? 10 ** -precision(terms.currency) : undefined
          }
          value={terms[field] ?? ""}
          onChange={(e) =>
            update({
              ...terms,
              [field]:
                field === "notice" ? Number(e.target.value) : e.target.value,
            })
          }
        />
      ))}
      <Select
        label="Risk assessment"
        options={[["", "Unassessed"], "Low", "Medium", "High"]}
        value={terms.risk ?? ""}
        onChange={(risk) => update({ ...terms, risk: risk as Terms["risk"] })}
      />
      <Select
        label="Currency"
        value={terms.currency}
        options={[...currencies]}
        onChange={(v) => update({ ...terms, currency: v as Terms["currency"] })}
      />
    </section>
  );
}
export function Detail({ data, doc: d, open, start, refresh }: DocumentProps) {
  const editable = data.user.role !== "viewer",
    path = "documents/" + d.id + "/",
    file = "/api/" + path + "file/";
  const { busy, run, error } = useAction(),
    [terms, change] = useState(d.terms),
    [blob, pdf] = useState<Blob | null>(null),
    [pages, ready] = useState(0),
    [notice, message] = useState(""),
    [text, set] = useState("");
  const act = (action: string, values = {}) =>
    void run(async () => {
      await api(path + action, values);
      await refresh();
      message("Changes saved");
      set("");
    });
  const completed = d.status === "Completed";
  useEffect(() => {
    if (d.digest)
      void run(async () =>
        pdf(
          await (
            await request(path + "file/" + (completed ? "final" : "source"))
          ).blob(),
        ),
      );
  }, [completed, path, d.digest, run]);
  useEffect(() => {
    if (
      !["In progress", "In review", "Approved", "Scheduled"].includes(d.status)
    )
      return;
    const update = () => void refresh();
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, [d.status, refresh]);
  const related = data.documents.filter(
    (other) => other.parent === d.id || d.parent === other.id,
  );
  const archive = d.legacy;
  return (
    <VStack gap={5}>
      <header className="line">
        <button type="button" className="text" onClick={() => go("Documents")}>
          <ArrowLeft /> Documents
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => void refresh()}
        >
          <RefreshCw /> Refresh
        </button>
      </header>
      <header className="line">
        <h1>{d.title}</h1>
        <StatusLabel value={d.status} />
      </header>
      {error}
      {notice && <output>{notice}</output>}
      <section className="record">
        <article className="sheets">
          {d.digest ? (
            <Pages file={blob} ready={ready} />
          ) : (
            <pre>{d.draft.body}</pre>
          )}
        </article>
        <aside>
          <VStack gap={4}>
            {editable && <Originals id={d.id} />}
            {d.delegation && editable && (
              <article className="recipient">
                <h2>Review delegation</h2>
                <p>
                  Proposed signer · {d.delegation.name} ({d.delegation.email}).
                  Review the new draft and set fresh access codes before
                  sending.
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    void run(async () => {
                      const child = await api<{ id: string }>(
                        path + "accept-delegate",
                        { request: d.delegation?.id },
                      );
                      open(child.id);
                    })
                  }
                >
                  Accept and create draft
                </button>
              </article>
            )}
            {d.status === "Scheduled" && d.draft.deliverAt && (
              <p>
                First delivery is scheduled for{" "}
                {new Date(d.draft.deliverAt).toLocaleString()}. No signing link
                is active. Void this request to cancel delivery.
              </p>
            )}
            {d.status === "Approved" && editable && (
              <Primary
                label="Send for signature"
                busy={busy}
                disabled={!blob || !pages}
                action={() =>
                  void run(async () => {
                    if (!blob) return;
                    await api(path + "send", {
                      reviewed: await sha256(await blob.arrayBuffer()),
                    });
                    await refresh();
                  })
                }
                icon={<Send />}
              />
            )}
            {d.links.length > 0 && (
              <>
                <h2>{data.smtp ? "Delivery queued" : "Share signing links"}</h2>
                <p>
                  {["localhost", "127.0.0.1", "[::1]"].includes(
                    location.hostname,
                  )
                    ? "These links work only on this computer. Try signing in a private window. For remote recipients, configure an HTTPS address."
                    : "Share each link privately with its named recipient."}{" "}
                  Expires {date(d.expires)}.
                </p>
                {d.links.map((l) => (
                  <article key={l.index} className="recipient">
                    <b>{d.draft.parties[l.index].name}</b>
                    <small>{d.draft.parties[l.index].email}</small>
                    <section className="flex">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          void run(async () => {
                            await navigator.clipboard.writeText(l.url);
                            message("Link copied");
                          })
                        }
                      >
                        <Copy /> Copy link
                      </button>
                      <a
                        className="text"
                        target="_blank"
                        rel="noreferrer"
                        href={l.url}
                      >
                        Open personal link
                      </a>
                    </section>
                  </article>
                ))}
              </>
            )}
            {(d.links.length > 0 ||
              (privateDelivery(d.draft) &&
                editable &&
                ["In review", "In progress"].includes(d.status))) && (
              <>
                {privateDelivery(d.draft) && (
                  <p>
                    Personal links are hidden. Check delivery history before
                    sending reminders.
                  </p>
                )}
                <section className="flex">
                  {data.smtp && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => act("remind")}
                    >
                      Send reminder
                    </button>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      if (confirm("Replace all active links?")) act("resend");
                    }}
                  >
                    Replace links
                  </button>
                </section>
              </>
            )}
            {d.deliveries.length > 0 && (
              <details>
                <summary>Delivery history</summary>
                {d.deliveries.map((j, i) => (
                  <p key={j.kind + j.email + String(i)}>
                    {j.kind} · {j.email} · {j.state}
                  </p>
                ))}
              </details>
            )}
            {d.digest && (
              <>
                <h2>
                  <ShieldCheck />{" "}
                  {archive
                    ? "Legacy archive"
                    : completed
                      ? d.sealed
                        ? "Certificate sealed"
                        : "Signed evidence"
                      : "Locked version"}
                </h2>
                <code>{d.fingerprint || d.digest}</code>
                <section className="flex">
                  <a className="text" href={file + "source"}>
                    <Download /> Original
                  </a>
                  {completed && (
                    <>
                      <a className="text" href={file + "final"}>
                        Signed PDF
                      </a>
                      <a className="text" href={file + "certificate"}>
                        Certificate
                      </a>
                      {!archive ? (
                        <a
                          className="text"
                          href={file + "proof"}
                          download="proof.json"
                        >
                          Evidence
                        </a>
                      ) : (
                        data.user.role === "owner" && (
                          <a
                            className="text"
                            href={file + "legacy"}
                            download="manifest.json"
                          >
                            Manifest
                          </a>
                        )
                      )}
                    </>
                  )}
                </section>
              </>
            )}
            {completed && !archive && <Verify id={d.id} />}
            {completed && !archive && data.user.role === "owner" && (
              <Payment doc={d} />
            )}
            {d.attachments.map((a) => (
              <a
                key={a.index}
                className="text"
                href={"/api/" + path + "attachment/" + a.index}
              >
                <Download />
                {a.label}
              </a>
            ))}
            {editable && !archive && (
              <section className="flex">
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    start(
                      {
                        ...d.draft,
                        deliverAt: undefined,
                        title: (completed ? "Renewal · " : "Copy · ") + d.title,
                        terms: {
                          ...d.terms,
                          effective: completed
                            ? d.terms.end
                            : d.terms.effective,
                          end: completed ? "" : d.terms.end,
                        },
                      },
                      d.id,
                    )
                  }
                >
                  {completed ? "Start renewal" : "Duplicate draft"}
                </button>
                {["In progress", "In review", "Approved", "Scheduled"].includes(
                  d.status,
                ) && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      if (
                        confirm("Void this request and invalidate its links?")
                      )
                        act("void");
                    }}
                  >
                    Void request
                  </button>
                )}
                {data.user.role === "owner" && (
                  <button
                    type="button"
                    className="text"
                    onClick={() => act("hold")}
                  >
                    {d.hold ? "Release legal hold" : "Place legal hold"}
                  </button>
                )}
              </section>
            )}
            {data.user.role === "owner" &&
              !archive &&
              !d.hold &&
              !d.parent &&
              !related.length &&
              ["Voided", "Declined", "Expired", "Completed"].includes(
                d.status,
              ) && (
                <details>
                  <summary>Retention</summary>
                  {d.eraseAt ? (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => act("cancel-erasure")}
                    >
                      Cancel erasure on {date(d.eraseAt)}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        if (
                          prompt(
                            "Files, signatures and history will be permanently erased after 30 days. Type the full document title to schedule erasure.",
                          ) === d.title
                        )
                          act("erase", { confirm: d.id });
                      }}
                    >
                      Schedule erasure
                    </button>
                  )}
                </details>
              )}
            {related.map((r) => (
              <button
                type="button"
                key={r.id}
                className="text"
                onClick={() => open(r.id)}
              >
                Related · {r.title}
              </button>
            ))}
            {completed && !archive && editable && (
              <>
                {d.archived && <p>Archived · {date(d.archived)}</p>}
                {!d.eraseAt && <ChangeDraft open={open} id={d.id} />}
                <h2>Agreement terms</h2>
                <TermsForm terms={terms} update={change} />
                <Primary
                  label="Save terms"
                  busy={busy}
                  action={() => act("terms", terms)}
                />
              </>
            )}
            {!archive && (
              <>
                <Intelligence doc={d} refresh={refresh} />
                <h2>Obligations</h2>
                {data.tasks
                  .filter((t) => t.doc === d.id)
                  .map((t) => (
                    <section key={t.id}>
                      <label className="check">
                        <input
                          type="checkbox"
                          disabled={
                            !editable || busy || (t.done && !!t.interval)
                          }
                          checked={t.done}
                          onChange={() => act("toggle", { id: t.id })}
                        />
                        {t.title} · {date(t.due)} · {t.assigned}
                      </label>
                      {!!t.interval && (
                        <p>
                          Every {t.interval} days
                          {editable && !t.done && (
                            <button
                              type="button"
                              disabled={busy}
                              className="text"
                              onClick={() => {
                                if (
                                  confirm(
                                    "Keep this obligation open but stop future repeats?",
                                  )
                                )
                                  act("stop-repeat", { id: t.id });
                              }}
                            >
                              Stop repeating
                            </button>
                          )}
                        </p>
                      )}
                      {!!t.escalate?.length && !t.done && (
                        <p>Escalation order · {t.escalate.join(" → ")}</p>
                      )}
                    </section>
                  ))}
                {editable && (
                  <>
                    <details>
                      <summary>Add obligation</summary>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = e.currentTarget;
                          const values = new FormData(f);
                          const task = {
                            title: values.get("title"),
                            assigned: values.get("assigned"),
                            due: values.get("due"),
                            interval: Number(values.get("interval")),
                            escalate: values.getAll("escalate").filter(Boolean),
                          };
                          void run(async () => {
                            await api(path + "task", task);
                            f.reset();
                            await refresh();
                            message("Obligation added");
                          });
                        }}
                      >
                        <Input label="Obligation" name="title" required />
                        <Input type="date" label="Due" name="due" required />
                        <label className="input">
                          Assigned to
                          <select name="assigned">
                            {data.members
                              .filter((m) => !m.suspended)
                              .map((m) => (
                                <option value={m.email} key={m.id}>
                                  {m.email}
                                </option>
                              ))}
                          </select>
                        </label>
                        <Input
                          label="Repeat every (days)"
                          name="interval"
                          type="number"
                          min={0}
                          max={3650}
                          defaultValue={0}
                        />
                        <p>
                          Use zero for one occurrence. Completing a repeated
                          item creates the next one from its due date.
                        </p>
                        <details>
                          <summary>Escalate overdue obligations</summary>
                          <p>
                            Choose different members in order. Each day overdue
                            adds one recipient when mail is configured. Blank
                            entries are skipped.
                          </p>
                          {[1, 2, 3].map((step) => (
                            <label className="input" key={step}>
                              Escalation {step}
                              <select name="escalate">
                                <option value="">No recipient</option>
                                {data.members
                                  .filter((m) => !m.suspended)
                                  .map((m) => (
                                    <option key={m.id} value={m.email}>
                                      {m.email}
                                    </option>
                                  ))}
                              </select>
                            </label>
                          ))}
                        </details>
                        <button
                          type="submit"
                          disabled={busy}
                          className="secondary"
                        >
                          Add obligation
                        </button>
                      </form>
                    </details>
                    <Input
                      label="Internal comment"
                      value={text}
                      onChange={(e) => set(e.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={!text.trim()}
                      onClick={() => act("comment", { text })}
                    >
                      Add comment
                    </button>
                  </>
                )}
              </>
            )}
            <h2>History</h2>
            <Timeline events={d.events} />
          </VStack>
        </aside>
      </section>
    </VStack>
  );
}
