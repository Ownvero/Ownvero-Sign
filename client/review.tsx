import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ShieldCheck,
  CheckCircle2,
  TriangleAlert,
  LockKeyhole,
  Send,
} from "lucide-react";
import { Dialog, Primary, request, fail, Select, useAction } from "./ui";
import { Pages } from "./pages";
import {
  compile,
  emailChallenge,
  privateDelivery,
  assuranceLabels,
  draftSchema,
  type Draft,
  type DraftIssue,
} from "../shared/model";
import { issues } from "../shared/readiness";
import { sha256 } from "./download";
import { VStack } from "@astryxdesign/core/Stack";

export function Review({
  draft,
  mail,
  codes,
  policy,
  back,
  send,
}: {
  draft: Draft;
  mail: boolean;
  codes: string[];
  policy?: { title: string; decline: (digest: string) => Promise<void> };
  back: (tab?: DraftIssue["tab"]) => void;
  send: (digest: string) => Promise<void>;
}) {
  const [error, setError] = useState(""),
    [preview, view] = useState<{ file: Blob; digest: string }>(),
    [pages, ready] = useState(0),
    [role, as] = useState("All");
  const { run, busy, error: requestError } = useAction();
  useEffect(() => {
    let active = true;
    void (async () => {
      const file = await (await request("preview", draft)).blob();
      const digest = await sha256(await file.arrayBuffer());
      if (active) view({ file, digest });
    })().catch((e) => {
      if (active) setError(fail(e));
    });
    return () => {
      active = false;
    };
  }, [draft]);
  const checked = draftSchema.safeParse(draft);
  const list = checked.success
    ? issues(checked.data, pages || 100, mail, codes,!!policy)
    : [];
  const invalid = checked.success ? null : checked.error.issues[0];
  if (invalid)
    list.push({
      block: true,
      tab:
        invalid.path[0] === "parties"
          ? "Recipients"
          : invalid.path[0] === "terms"
            ? "Terms"
            : invalid.path[0] === "lines"
              ? "Pricing"
              : invalid.path[0] === "fields"
                ? "Fields"
                : "Write",
      message: invalid.path.join(" · ") + " · " + invalid.message,
    });
  const people = draft.parties
    .map((p, i) => ({ ...p, i }))
    .sort(
      (a, b) =>
        Number(b.role === "approver") - Number(a.role === "approver") ||
        Number(a.role === "copy") - Number(b.role === "copy") ||
        a.order - b.order,
    );
  const approval = people.some((p) => p.role === "approver");
  const blockers = list.filter((m) => m.block);
  return (
    <Dialog
      title={
        policy?.title ??
        (blockers.length ? "Check your document" : "Review before sending")
      }
      close={() => {
        if (!busy) back();
      }}
    >
      <section className="send-check">
        <section className="proof-sheet">
          <Select
            label="Show fields for"
            value={role}
            onChange={as}
            options={[
              ["All", "All recipients"],
              ...people
                .filter((p) => p.role !== "copy")
                .map(
                  (p) =>
                    [String(p.i), p.name || "Recipient " + (p.i + 1)] as [
                      string,
                      string,
                    ],
                ),
            ]}
          />
          <section className="sheets">
            {error ? (
              <p role="alert" className="error">
                {error}
              </p>
            ) : (
              <Pages
                file={preview?.file || null}
                ready={ready}
                overlay={(page) =>
                  draft.fields.map(
                    (f, i) =>
                      f.page === page &&
                      (role === "All" || Number(role) === f.party) && (
                        <mark
                          key={String(i + 1)}
                          style={{
                            top: f.y * 100 + "%",
                            left: f.x * 100 + "%",
                            width: f.w * 100 + "%",
                            height: f.h * 100 + "%",
                          }}
                        >
                          {f.label || f.type}
                        </mark>
                      ),
                  )
                }
              />
            )}
          </section>
        </section>
        <VStack gap={3}>
          <h2>{compile(draft).title || "Untitled"}</h2>
          <p>
            {pages
              ? pages + " " + (pages === 1 ? "page" : "pages") + " · "
              : ""}
            {draft.fields.length} placed fields · Expires in {draft.days} days
          </p>
          {policy && (
            <>
              <b>Internal review only. No links will be issued.</b>
              <p>
                {draft.terms.counterparty} · {draft.terms.kind} ·{" "}
                {draft.terms.department || "No department"} ·{" "}
                {draft.terms.risk || "Unassessed"} risk
              </p>
              <p>
                {draft.terms.currency} {draft.terms.value || "—"} ·{" "}
                {draft.terms.effective || "—"} – {draft.terms.end || "—"}
              </p>
              <p>{draft.terms.metadata}</p>
            </>
          )}
          {list.map((v) => (
            <button
              className={"review-fix" + (v.block ? " stop" : "")}
              type="button"
              key={v.message}
              disabled={busy}
              onClick={() => back(v.tab)}
            >
              <TriangleAlert />
              <section>
                <b>
                  {v.block ? "Fix" : "Review"} · {v.tab}
                </b>
                <p>{v.message}</p>
              </section>
              <ArrowUpRight />
            </button>
          ))}
          {!blockers.length && preview && pages > 0 && (
            <strong className="ok-line">
              <CheckCircle2 /> Content and routing checks passed
            </strong>
          )}
          <section className="routing">
            {people.map((p) => (
              <section key={p.i}>
                <strong>
                  {p.role === "approver"
                    ? "Review"
                    : p.role === "copy"
                      ? "Copy"
                      : "Step " + p.order}
                </strong>
                <section>
                  <b>
                    {p.name} · {p.role}
                  </b>
                  <p>{p.email}</p>
                  <small>
                    {p.role !== "copy" && (
                      <>
                        {emailChallenge(draft, p) ||
                        codes[p.i] ||
                        draft.assurance === "member" ? (
                          <LockKeyhole />
                        ) : null}{" "}
                        {emailChallenge(draft, p) ? "Email code · " : ""}
                        {draft.assurance === "member" ? "Authenticator · " : ""}
                        {codes[p.i] ? "Access code · " : ""}
                        {
                          draft.fields.filter((f) => f.party === p.i).length
                        }{" "}
                        {draft.fields.filter((f) => f.party === p.i).length ===
                        1
                          ? "field"
                          : "fields"}
                      </>
                    )}
                  </small>
                </section>
              </section>
            ))}
          </section>
          <p>
            <b>{assuranceLabels[draft.assurance ?? "handoff"]}</b>
            <br />
            {privateDelivery(draft)
              ? "Signing links go to the recipients’ mailboxes. The workspace cannot display them."
              : "The owner and document creator can retrieve personal links for private handoff."}
          </p>
          {draft.deliverAt && (
            <p>
              <b>First delivery</b> ·{" "}
              {new Date(draft.deliverAt).toLocaleString()} (
              {new Date(draft.deliverAt).toUTCString()})
            </p>
          )}
          <p>
            {approval
              ? "Reviewers go first. After approval you release the document for signing. "
              : ""}
            {mail
              ? "Delivery uses your connected mail service."
              : "Manual delivery. Share each link privately after locking."}{" "}
            Every signature appears on the closing page.
          </p>
          {preview && (
            <details>
              <summary>
                <ShieldCheck /> Check the exact PDF
              </summary>
              <p>
                This fingerprint is checked again when you lock this version.
                Field outlines are guides.
              </p>
              <code>{preview.digest}</code>
            </details>
          )}
          {requestError}
          <section className="flex">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => back()}
            >
              {policy ? "Back to approvals" : "Keep editing"}
            </button>
            {policy && preview && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void run(() => policy.decline(preview.digest))}
              >
                Request changes
              </button>
            )}
            {!blockers.length && (
              <Primary
                label={
                  policy
                    ? "Approve version"
                    : draft.deliverAt
                      ? "Lock and schedule"
                      : approval
                        ? "Lock and request approval"
                        : mail
                          ? "Lock and send"
                          : "Lock and create links"
                }
                icon={<Send />}
                busy={busy}
                disabled={!preview || !pages || !!error}
                action={() => {
                  if (preview) void run(() => send(preview.digest));
                }}
              />
            )}
          </section>
        </VStack>
      </section>
    </Dialog>
  );
}
