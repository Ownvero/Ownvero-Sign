import { useEffect, useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { api, Input, useAction } from "./ui";

export function SSOLogin() {
  const [enabled, set] = useState(false);
  const [code, enter] = useState("");
  const { busy, run, error } = useAction();
  useEffect(() => {
    void api<{ enabled: boolean }>("oidc")
      .then((s) => set(s.enabled))
      .catch(() => set(false));
  }, []);
  if (!enabled) return null;
  const route = location.hash;
  const pending = route === "#/Home/sso-code";
  const start = () =>
    void run(async () => {
      const { url } = await api<{ url: string }>("oidc/start", {});
      location.assign(url);
    });
  const finish = () =>
    void run(async () => {
      await api("oidc/mfa", { code });
      location.replace("/#/Home");
    });
  return (
    <VStack gap={3}>
      {route === "#/Home/sso-error" && (
        <p role="alert" className="error">
          Single sign-on failed. Sign in with your password and check your
          identity link in Settings.
        </p>
      )}
      {error}
      {pending && (
        <>
          <Input
            label="Authenticator code for single sign-on"
            autoComplete="one-time-code"
            inputMode="numeric"
            value={code}
            onChange={(e) => enter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                finish();
              }
            }}
          />
          <button
            type="button"
            className="secondary"
            disabled={busy || !code}
            onClick={finish}
          >
            Verify and sign in
          </button>
        </>
      )}
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={start}
      >
        {pending ? "Restart single sign-on" : "Use single sign-on"}
      </button>
    </VStack>
  );
}

type Status = { enabled: boolean; issuer: string | null; factor: boolean };
export function LinkSSO() {
  const [state, set] = useState<Status>();
  const [notice, show] = useState(
    location.hash === "#/Settings/sso-error"
      ? "Unable to link this identity. Check that it is available and retry."
      : "",
  );
  const { busy, run, error } = useAction();
  useEffect(() => {
    void run(async () => set(await api<Status>("oidc/link")));
  }, [run]);
  if (!state?.issuer && !state?.enabled && !notice) return error || null;
  const linked = Boolean(state?.issuer);
  return (
    <VStack gap={3}>
      <h3>Single sign-on</h3>
      {notice && <p role="status">{notice}</p>}
      {state && (
        <>
          <p>
            {linked
              ? `Linked to ${state.issuer}. Unlinking signs out your other sessions.`
              : "Add a second way to sign in to this account. Use your own identity when prompted."}
          </p>
          <details>
            <summary>{linked ? "Unlink identity" : "Link identity"}</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = {
                  ...Object.fromEntries(new FormData(form)),
                  consent: true,
                };
                form.reset();
                void run(async () => {
                  if (linked) {
                    await api("oidc/unlink", data);
                    set(await api<Status>("oidc/link"));
                    show("Single sign-on disconnected.");
                  } else {
                    const { url } = await api<{ url: string }>(
                      "oidc/link",
                      data,
                    );
                    location.assign(url);
                  }
                });
              }}
            >
              <VStack gap={3}>
                <Input
                  label="Confirm your Ownvero Sign password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                />
                {state.factor && (
                  <Input
                    label="Current authenticator code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                  />
                )}
                <button type="submit" disabled={busy} className="secondary">
                  {linked ? "Confirm unlink" : "Continue to identity provider"}
                </button>
              </VStack>
            </form>
          </details>
        </>
      )}
      {error}
    </VStack>
  );
}
