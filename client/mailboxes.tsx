import { useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { api, useAction } from "./ui";

const names = {
  google: "Gmail / Google Workspace",
  microsoft: "Outlook / Microsoft 365",
};
type Provider = keyof typeof names;
type Status = {
  providers: Provider[];
  connected: {
    address: string;
    provider: Provider;
    issue: string | null;
  } | null;
};

export function Mailboxes({ refresh }: { refresh: () => Promise<void> }) {
  const [status, set] = useState<Status>();
  const [consent, agree] = useState(false);
  const [notice, show] = useState(
    location.hash === "#/Settings/mailbox-error"
      ? "Connection did not finish. Check provider consent, sign in again and retry."
      : "",
  );
  const { run, busy, error } = useAction();
  async function reload() {
    set(await api<Status>("mailboxes"));
  }
  useEffect(() => {
    let active = true;
    void api<Status>("mailboxes")
      .then((data) => {
        if (active) set(data);
      })
      .catch(() => {
        if (active)
          show("Could not load mailbox settings. Reopen Settings to retry.");
      });
    return () => {
      active = false;
    };
  }, []);
  const current = status?.connected;
  if (!current && !status?.providers.length && !notice) return error || null;
  function connect(provider: Provider) {
    void run(async () => {
      const { url } = await api<{ url: string }>("mailboxes/start", {
        provider,
        consent,
      });
      location.assign(url);
    });
  }
  function disconnect() {
    if (
      !confirm(
        "Disconnect this mailbox? Pending messages may use the installation’s SMTP service if it is configured.",
      )
    )
      return;
    void run(async () => {
      const { revoked } = await api<{ revoked: boolean }>(
        "mailboxes/disconnect",
        {},
      );
      show(
        revoked
          ? "Disconnected. Google accepted the revocation request."
          : "Disconnected here. Remove the app’s permissions in your mailbox provider’s account settings too.",
      );
      agree(false);
      await reload();
      await refresh();
    });
  }
  return (
    <VStack gap={3}>
      <h3>Workspace mailbox</h3>
      {notice && <p role="status">{notice}</p>}
      {error}
      {current ? (
        <>
          <p>
            All workspace messages use <strong>{current.address}</strong>{" "}
            through {names[current.provider]}.
          </p>
          {current.issue && (
            <p className="error" role="alert">
              {current.issue}
            </p>
          )}
          <section>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={disconnect}
            >
              Disconnect mailbox
            </button>
          </section>
        </>
      ) : status && status.providers.length > 0 ? (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => agree(e.target.checked)}
            />
            Allow all workspace senders to use this mailbox for invitations,
            reminders, access codes and signed agreements.
          </label>
          <section className="flex">
            {status.providers.map((provider) => (
              <button
                key={provider}
                type="button"
                className="secondary"
                disabled={!consent || busy}
                onClick={() => connect(provider)}
              >
                Connect {names[provider]}
              </button>
            ))}
          </section>
        </>
      ) : null}
    </VStack>
  );
}
