import { Fragment, useCallback, useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { redline } from "../shared/redline";
import {
  api,
  Brand,
  date,
  Failure,
  fail,
  Input,
  Primary,
  useAction,
} from "./ui";

type Exchange = {
  excerpt: string;
  expires: string;
  messages: {
    turn?: number;
    sender: "Team" | "Guest";
    at: string;
    proposal?: string;
    comment: string;
  }[];
};
type Room = Exchange & { id: string };
type Status = { revision: number; status: string; rooms: Room[] };

function Changes({ before, after }: { before: string; after: string }) {
  const comparison = redline(before, after);
  return (
    <section className="redline">
      <article aria-label="Proposed changes">
        {comparison.changes.map((change, i) => {
          const prior = comparison.changes[i - 1];
          return (
            <Fragment key={change.start}>
              {after.slice(
                prior ? prior.start + prior.added.length : 0,
                change.start,
              )}
              {change.removed && <del>{change.removed}</del>}
              {change.added && <ins>{change.added}</ins>}
              {i === comparison.changes.length - 1 &&
                after.slice(change.start + change.added.length)}
            </Fragment>
          );
        })}
      </article>
    </section>
  );
}

function Thread({
  room,
  busy,
  deliver,
  guest = false,
}: {
  room: Exchange;
  busy: boolean;
  deliver: (
    data: { comment: string; proposal?: string; turn: number },
    reset: () => void,
  ) => void;
  guest?: boolean;
}) {
  const [proposal, edit] = useState(room.excerpt),
    [text, write] = useState("");
  const changed = proposal !== room.excerpt && proposal.trim().length > 0;
  return (
    <VStack gap={3}>
      <small>Shared passage · Expires {date(room.expires)}</small>
      <pre>{room.excerpt}</pre>
      <section aria-live="polite">
        {room.messages.map((m) => (
          <article key={m.turn ?? m.at}>
            <b>{m.sender}</b> · <small>{new Date(m.at).toLocaleString()}</small>
            <p>{m.comment}</p>
            {m.proposal && <Changes before={room.excerpt} after={m.proposal} />}
          </article>
        ))}
      </section>
      {room.messages.length < 40 ? (
        <>
          {guest && (
            <label className="input">
              Proposed wording
              <textarea
                value={proposal}
                disabled={busy}
                onChange={(e) => edit(e.target.value)}
                maxLength={3000}
                rows={5}
              />
            </label>
          )}
          {changed && <Changes before={room.excerpt} after={proposal} />}
          <Input
            label={guest ? "Comment" : "Reply to guest"}
            value={text}
            disabled={busy}
            maxLength={800}
            onChange={(e) => write(e.target.value)}
          />
          <Primary
            label={changed ? "Propose change" : "Post comment"}
            busy={busy}
            disabled={!text.trim()}
            action={() =>
              deliver(
                {
                  comment: text,
                  proposal: changed ? proposal : undefined,
                  turn: room.messages.length,
                },
                () => {
                  write("");
                  edit(room.excerpt);
                },
              )
            }
          />
        </>
      ) : (
        <p>This thread reached its message limit.</p>
      )}
    </VStack>
  );
}

// Fetch only while visible. Stop after a short interval to avoid extending a
// workspace session merely because an idle editor left a discussion open.
function useDiscussion<T>(path: string, active: boolean, token?: string) {
  const [room, show] = useState<T>(),
    [error, report] = useState("");
  const refresh = useCallback(async () => {
    try {
      const next = await api<T>(
        path,
        token === undefined ? undefined : { token },
      );
      show(next);
      report("");
    } catch (e) {
      if (e instanceof Failure && [401, 403, 404, 410].includes(e.status))
        show(undefined);
      report(fail(e));
    }
  }, [path, token]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const end = Date.now() + 5 * 60 * 1000;
    const timer = setInterval(() => {
      if (Date.now() > end) clearInterval(timer);
      else if (document.visibilityState === "visible") void refresh();
    }, 8000);
    return () => clearInterval(timer);
  }, [active, refresh]);
  const status = (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!room && !error && active && <p>Opening discussion…</p>}
      <button type="button" className="text" onClick={() => void refresh()}>
        Refresh discussion
      </button>
    </>
  );
  return { room, status, refresh };
}

export function GuestDiscussion({ token }: { token: string }) {
  const { room, status, refresh } = useDiscussion<Exchange>(
    "discussion",
    true,
    token,
  );
  const { run, busy, error } = useAction();
  return (
    <article className="gate">
      <form onSubmit={(e) => e.preventDefault()}>
        <VStack gap={4}>
          <Brand />
          <h1>Review a passage</h1>
          <p>
            Anyone with this link can read and comment. Proposals go to the
            drafting team for review. Keep sensitive details out of your
            comments.
          </p>
          {status}
          {room && (
            <Thread
              room={room}
              guest
              busy={busy}
              deliver={(data, reset) =>
                void run(async () => {
                  await api("discussion", { token, ...data });
                  reset();
                  await refresh();
                })
              }
            />
          )}
          {error}
        </VStack>
      </form>
    </article>
  );
}
type Props = {
  id: string;
  getSelection: () => { start: number; excerpt: string };
  revision: number;
  save: () => Promise<number>;
  accepted: (revision: number, body: string) => void;
};

export function Negotiation({
  id,
  getSelection,
  save,
  revision,
  accepted,
}: Props) {
  const path = "documents/" + id + "/room";
  const [active, toggle] = useState(false),
    [shared, share] = useState<{ url: string; id: string }>();
  const { room: state, status, refresh } = useDiscussion<Status>(path, active);
  const { run, error, busy } = useAction();
  const stale =
    state && (state.revision !== revision || state.status !== "Draft");
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>Negotiate a passage</summary>
      <VStack gap={3}>
        <p>
          Select up to 3,000 characters in the draft. Anyone with the private
          link can see the selected text and this discussion. Changing the draft
          closes all guest links.
        </p>
        {status}
        {stale && (
          <p>Version changed. Refresh the discussion or reopen this draft.</p>
        )}
        {error}
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const part = getSelection();
              if (!part.excerpt.trim() || part.excerpt.length > 3000)
                throw new Error("Select a passage in the editor first.");
              if (
                !confirm(
                  "Share only this text for seven days?\n\n" + part.excerpt,
                )
              )
                return;
              const current = await save();
              share(
                await api<{ url: string; id: string }>(path, {
                  ...part,
                  action: "share",
                  revision: current,
                }),
              );
              await refresh();
            })
          }
        >
          Create guest link
        </button>
        {state?.rooms.map((room) => (
          <article className="recipient" key={room.id}>
            <VStack gap={3}>
              {shared?.id === room.id && (
                <>
                  <Input
                    label="Private discussion link"
                    value={shared.url}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                  <small>Copy now. This link is only shown once.</small>
                </>
              )}
              <Thread
                room={room}
                busy={busy}
                deliver={(data, reset) =>
                  void run(async () => {
                    await api(path, {
                      ...data,
                      action: "reply",
                      room: room.id,
                    });
                    reset();
                    await refresh();
                  })
                }
              />
              {room.messages.some((m) => m.proposal) && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || stale}
                  onClick={() =>
                    void run(async () => {
                      if (
                        !confirm(
                          "Apply the latest proposed wording as a new revision and close every guest link for this draft?",
                        )
                      )
                        return;
                      const current = await save();
                      const result = await api<{
                        revision: number;
                        body: string;
                      }>(path, {
                        action: "accept",
                        room: room.id,
                        turn: room.messages.length,
                        revision: current,
                      });
                      accepted(result.revision, result.body);
                      await refresh();
                    })
                  }
                >
                  Accept latest proposal
                </button>
              )}
              <button
                type="button"
                className="text"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api(path, { action: "close", room: room.id });
                    await refresh();
                  })
                }
              >
                Close discussion
              </button>
            </VStack>
          </article>
        ))}
      </VStack>
    </details>
  );
}
