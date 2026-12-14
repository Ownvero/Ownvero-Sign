import { useState, type ReactNode } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import {
  api,
  go,
  Primary,
  Brand,
  useAction,
  Input,
  request,
  Dialog,
} from "./ui";
import { Pages } from "./pages";
import { sha256 } from "./download";

type Preview = { file: Blob; digest: string };
async function preview(path: string, body: unknown) {
  const file = await (await request(path, body)).blob();
  return { file, digest: await sha256(await file.arrayBuffer()) };
}

function CheckCopy({
  copy,
  title,
  confirm,
  label,
  busy,
  close,
  children,
}: {
  copy: Preview;
  title: string;
  confirm: () => void;
  label: string;
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const [count, ready] = useState(0);
  return (
    <Dialog title={title} close={close}>
      <section className="send-check">
        <section className="proof-sheet">
          <section className="sheets">
            <Pages file={copy.file} ready={ready} />
          </section>
        </section>
        <VStack gap={3}>
          {children}
          <details>
            <summary>PDF fingerprint</summary>
            <code>{copy.digest}</code>
          </details>
          <Primary
            label={label}
            busy={busy}
            disabled={!count || busy}
            action={confirm}
          />
          <button
            className="secondary"
            type="button"
            onClick={close}
            disabled={busy}
          >
            Back
          </button>
        </VStack>
      </section>
    </Dialog>
  );
}

export function StartForm({ token }: { token: string }) {
  const [key] = useState(() => crypto.randomUUID()),
    [queued, sent] = useState(false),
    [review, show] = useState<{
      copy: Preview;
      details: Record<string, FormDataEntryValue>;
    }>(),
    { busy, error, run } = useAction();
  if (queued)
    return (
      <article className="gate">
        <VStack gap={4}>
          <Brand />
          <h1>Check your email</h1>
          <p>
            Your personal signing link is queued for delivery. If it does not
            arrive, contact the sender.
          </p>
        </VStack>
      </article>
    );
  return (
    <article className="gate">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const details = Object.fromEntries(new FormData(e.currentTarget));
          void run(async () => {
            const copy = await preview("public/preview", {
              token,
              key,
              ...details,
            });
            show({ copy, details });
          });
        }}
      >
        <VStack gap={5}>
          <Brand />
          <h1>Request your copy</h1>
          <p>
            Check your details and the personalised PDF before opening a signing
            request.
          </p>
          <Input label="Full name" name="name" maxLength={90} required />
          <Input label="Email" type="email" name="email" required />
          {!review && error}
          <Primary busy={busy} label="Continue to review" submit />
        </VStack>
      </form>
      {review && (
        <CheckCopy
          title="Review your copy"
          copy={review.copy}
          label="Start signing request"
          busy={busy}
          close={() => show(undefined)}
          confirm={() =>
            void run(async () => {
              const { url } = await api<{ url?: string }>("public/start", {
                token,
                key,
                ...review.details,
                reviewed: review.copy.digest,
              });
              if (url) location.replace(url);
              else sent(true);
            })
          }
        >
          <h2>{String(review.details.name)}</h2>
          <p>{String(review.details.email)}</p>
          <p>Starting a request records your details. You can still decline.</p>
          {error}
        </CheckCopy>
      )}
    </article>
  );
}

type Person = { name: string; email: string };
type Review = {
  copy: Preview;
  revision: number;
  recipients: Person[];
  hashes: string[];
};
export function Distribution({
  id,
  save,
  existing,
  enabled,
}: {
  id: string;
  save: () => Promise<number>;
  existing?: string;
  enabled: boolean;
}) {
  const { busy, error, run } = useAction(),
    [text, change] = useState(""),
    [key, set] = useState(() => crypto.randomUUID()),
    [review, show] = useState<Review>(),
    [url, share] = useState(existing);
  const path = "documents/" + id + "/";
  function begin(batch: boolean) {
    void run(async () => {
      const recipients = batch
        ? text
            .trim()
            .split("\n")
            .filter((row) => row.trim())
            .map((row) => {
              const [name, email, ...extra] = row.split(",");
              if (!name.trim() || !email?.trim() || extra.length)
                throw Error(
                  "Use one name and email per line, separated by a comma.",
                );
              return { name: name.trim(), email: email.trim().toLowerCase() };
            })
        : [];
      if (
        recipients.length > 20 ||
        new Set(recipients.map((p) => p.email)).size !== recipients.length
      )
        throw Error("Use up to 20 different email addresses.");
      const revision = await save();
      const copy = await preview(path + "distribution-preview", {
        revision,
        person: recipients[0],
      });
      show({ copy, revision, recipients, hashes: [] });
    });
  }
  const person = review?.recipients[review.hashes.length];
  const more = review && review.hashes.length + 1 < review.recipients.length;
  function accept() {
    if (!review) return;
    const { copy, recipients, revision } = review;
    void run(async () => {
      if (!recipients.length) {
        const { token } = await api<{ token: string }>(path + "form", {
          revision,
          reviewed: copy.digest,
        });
        share(location.origin + "/#/form/" + token);
      } else {
        const hashes = [...review.hashes, copy.digest];
        if (more) {
          const next = await preview(path + "distribution-preview", {
            revision,
            person: recipients[hashes.length],
          });
          show({ ...review, copy: next, hashes });
          return;
        }
        await api(path + "batch", {
          revision,
          key,
          recipients,
          reviewed: hashes,
        });
        go("Documents");
      }
      show(undefined);
    });
  }
  return (
    <details>
      <summary>Bulk sending and reusable forms</summary>
      <VStack gap={3}>
        {!review && error}
        {enabled ? (
          <>
            <p>
              Each person receives a separate copy. Their name fills the{" "}
              <code>{"{{client}}"}</code> variable. Use one signer without a
              shared access code.
            </p>
            <label className="input">
              One name and email per line, up to 20
              <textarea
                value={text}
                disabled={busy}
                rows={4}
                placeholder="Alex Cole, alex@example.org"
                onChange={(e) => {
                  change(e.target.value);
                  set(crypto.randomUUID());
                }}
              />
            </label>
            <button
              type="button"
              className="secondary"
              disabled={!text.trim() || busy}
              onClick={() => begin(true)}
            >
              Review individual requests
            </button>
            <p>
              Anyone with the form link can request a personal copy of this
              version for 30 days. Publish only content suitable for public
              sharing.
            </p>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => begin(false)}
            >
              Review reusable form
            </button>
          </>
        ) : (
          <p>
            Choose one signer, manual sharing or private email delivery and no
            individual access code.
          </p>
        )}
        {review && (
          <CheckCopy
            key={review.hashes.length}
            copy={review.copy}
            busy={busy}
            close={() => show(undefined)}
            confirm={accept}
            title={
              person
                ? "Review copy " +
                  (review.hashes.length + 1) +
                  " of " +
                  review.recipients.length
                : "Review public form"
            }
            label={
              person
                ? more
                  ? "Accept and review next"
                  : "Send all reviewed requests"
                : "Publish form"
            }
          >
            {person ? (
              <>
                <h2>{person.name}</h2>
                <p>{person.email}</p>
                <p>
                  Check this person’s exact PDF. All copies will be issued
                  together.
                </p>
              </>
            ) : (
              <p>
                “Recipient” represents the name each visitor supplies.
                Publishing allows that substitution, replaces the previous link
                and makes the contents public to anyone with the new link.
              </p>
            )}
            {error}
          </CheckCopy>
        )}
        {url && (
          <>
            <Input
              label="Reusable form link"
              readOnly
              onFocus={(e) => e.target.select()}
              value={url}
            />
            <button
              type="button"
              className="secondary"
              onClick={() =>
                void run(async () => {
                  await api(path + "unpublish", {});
                  share(undefined);
                })
              }
            >
              Close form
            </button>
          </>
        )}
      </VStack>
    </details>
  );
}
