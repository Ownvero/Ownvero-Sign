import { useState, useEffect } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { KeyRound, ShieldCheck, Monitor, Mail, Download } from "lucide-react";
import {
  api,
  Dialog,
  Input,
  Primary,
  useAction,
  date,
  type ViewProps,
} from "./ui";
import { saveFile } from "./download";

type Access = {
  member: string;
  sessions: { id: string; current: boolean; seen: string; expires: string }[];
  invites: { id: string; email: string; role: string; expires: string }[];
  keys: { id: string; scope: string; created: string }[];
  provision: boolean;
  local: boolean;
  remaining: number;
};
export function Security({
  data,
  refresh,
}: Pick<ViewProps, "data" | "refresh">) {
  const { user } = data;
  const [info, show] = useState<Access>();
  const { run, error, busy } = useAction();
  const [factor, set] = useState(false);
  const [recovery, save] = useState<string[]>([]);
  const [setup, scan] = useState<{ secret: string; qr: string }>();
  const [notice, say] = useState("");
  useEffect(() => {
    let active = true;
    void api<Access>("security")
      .then((v) => {
        if (!active) return;
        if (v.member !== data.user.id) {
          show(undefined);
          say(
            "This account changed in another window. Reload to see its access settings.",
          );
        } else show(v);
      })
      .catch(() => say("Unable to load sign-in details. Reload to try again."));
    return () => {
      active = false;
    };
  }, [data]);
  function change(action: string, id: string, what: string) {
    if (confirm(what))
      void run(async () => {
        await api("settings/" + action, { id });
        say("Access updated.");
        await refresh();
      });
  }
  const close = () => {
    set(false);
    scan(undefined);
    save([]);
  };
  return (
    <VStack gap={3}>
      <h2>
        <ShieldCheck /> Security & access
      </h2>
      {notice && <p role="status">{notice}</p>}
      {!factor && error}
      {info && (
        <>
          {info.provision && (
            <p className="error">
              Additional workspaces can be created using the setup key. Disable
              multiple workspace setup or remove SETUP_KEY when finished.
            </p>
          )}
          <section className="security-row">
            <section>
              <b>Two-step sign-in</b>
              <p>
                {user.mfa
                  ? "Enabled · " + info.remaining + " recovery codes left"
                  : "Add an authenticator app and save single-use recovery codes."}
              </p>
            </section>
            <button
              type="button"
              className="secondary"
              onClick={() => set(true)}
            >
              {user.mfa ? "Replace recovery codes" : "Set up authenticator"}
            </button>
          </section>
          <details>
            <summary>
              <Monitor /> Active sessions ({info.sessions.length})
            </summary>
            {info.sessions.map((s) => (
              <section className="security-row" key={s.id}>
                <section>
                  <b>
                    {s.current ? "This session" : "Session " + s.id.slice(0, 6)}
                  </b>
                  <p>
                    Last active {new Date(s.seen).toLocaleString()} · Expires{" "}
                    {new Date(s.expires).toLocaleString()}
                  </p>
                </section>
                {!s.current && (
                  <button
                    className="text"
                    type="button"
                    onClick={() =>
                      change("end-session", s.id, "Sign out this session?")
                    }
                  >
                    Sign out
                  </button>
                )}
              </section>
            ))}
          </details>
          {info.invites.length > 0 && (
            <details open>
              <summary>
                <Mail /> Pending invitations ({info.invites.length})
              </summary>
              {info.invites.map((v) => (
                <section className="security-row" key={v.id}>
                  <section>
                    <b>{v.email}</b>
                    <p>
                      {v.role} · Expires {new Date(v.expires).toLocaleString()}
                    </p>
                  </section>
                  <button
                    className="text"
                    type="button"
                    onClick={() =>
                      change(
                        "withdraw",
                        v.id,
                        "Withdraw the invitation for " + v.email + "?",
                      )
                    }
                  >
                    Withdraw
                  </button>
                </section>
              ))}
            </details>
          )}
          {info.keys.length > 0 && (
            <details open>
              <summary>
                <KeyRound /> Active service keys ({info.keys.length})
              </summary>
              {info.keys.map((v) => (
                <section className="security-row" key={v.id}>
                  <section>
                    <b>
                      {v.scope === "draft"
                        ? "Read and create"
                        : v.scope === "status"
                          ? "Status only"
                          : "Read only"}{" "}
                      · {v.id.slice(0, 8)}
                    </b>
                    <p>Created {date(v.created)}</p>
                  </section>
                  <button
                    type="button"
                    className="text"
                    onClick={() =>
                      change(
                        "drop-key",
                        v.id,
                        "Revoke this key? Integrations using it will lose access.",
                      )
                    }
                  >
                    Revoke key
                  </button>
                </section>
              ))}
            </details>
          )}
        </>
      )}
      {factor && (
        <Dialog
          title={
            recovery.length
              ? "Keep your recovery codes"
              : user.mfa
                ? "Replace recovery codes"
                : "Set up your authenticator"
          }
          close={close}
        >
          {recovery.length ? (
            <VStack gap={3}>
              <p>
                Save these codes in a private password manager. Each can replace
                an authenticator code once at password sign-in. Using one signs
                out your other sessions. You won’t see this list again.
              </p>
              <pre>{recovery.join("\n")}</pre>
              <button
                className="secondary"
                type="button"
                onClick={() =>
                  saveFile(
                    new Blob([recovery.join("\n") + "\n"], {
                      type: "text/plain",
                    }),
                    "ownvero-sign-recovery.txt",
                  )
                }
              >
                <Download /> Save codes
              </button>
              <Primary label="I’ve saved my codes" action={close} />
            </VStack>
          ) : (
            <form
              key={setup ? "confirm" : "start"}
              onSubmit={(event) => {
                event.preventDefault();
                const fields = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                void run(async () => {
                  if (!user.mfa && !setup) {
                    scan(
                      await api<{ secret: string; qr: string }>(
                        "settings/factor",
                        fields,
                      ),
                    );
                    return;
                  }
                  const result = await api<{ recovery: string[] }>(
                    "settings/" + (setup ? "confirm" : "replace-codes"),
                    fields,
                  );
                  save(result.recovery);
                  scan(undefined);
                  await refresh();
                });
              }}
            >
              <VStack gap={3}>
                {setup ? (
                  <>
                    <p>
                      Scan this code with your authenticator app, then enter the
                      six digits. Setup expires in ten minutes.
                    </p>
                    <img
                      src={setup.qr}
                      alt="Authenticator setup QR code"
                      width="180"
                      height="180"
                    />
                    <details>
                      <summary>Can’t scan the code?</summary>
                      <code>{setup.secret}</code>
                    </details>
                  </>
                ) : (
                  <>
                    <p>
                      {user.mfa
                        ? "Your old recovery codes will stop working."
                        : "Confirm your password to pair an authenticator app."}
                    </p>
                    <Input
                      label="Current password"
                      name="password"
                      autoComplete="current-password"
                      type="password"
                      required
                    />
                  </>
                )}
                {(user.mfa || setup) && (
                  <Input
                    label="Authenticator code"
                    name="code"
                    pattern="[0-9]{6}"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                  />
                )}
                {error}
                <Primary
                  submit
                  busy={busy}
                  label={
                    setup
                      ? "Enable two-step sign-in"
                      : user.mfa
                        ? "Generate new codes"
                        : "Continue"
                  }
                />
              </VStack>
            </form>
          )}
        </Dialog>
      )}
    </VStack>
  );
}
