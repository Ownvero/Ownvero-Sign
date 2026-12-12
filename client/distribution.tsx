import { useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { api, go, Primary, Brand, useAction, Input } from "./ui";
export function StartForm({ token }: { token: string }) {
  const [key] = useState(() => crypto.randomUUID()),
    { busy, error, run } = useAction();
  return (
    <article className="gate">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          void run(async () => {
            const { url } = await api<{ url: string }>("public/start", {
              token,
              key,
              ...data,
            });
            location.replace(url);
          });
        }}
      >
        <VStack gap={5}>
          <Brand />
          <h1>Request your copy</h1>
          <p>
            Enter your details to open a personal copy for review. You can
            decline after reading.
          </p>
          <Input label="Full name" name="name" maxLength={90} required />
          <Input label="Email" type="email" name="email" required />
          {error}
          <Primary busy={busy} label="Continue to review" submit />
        </VStack>
      </form>
    </article>
  );
}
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
    [url, share] = useState(existing);
  const path = "documents/" + id + "/";
  const recipients = text
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((row) => {
      const [name, email] = row.split(",");
      return { name: name.trim(), email: email?.trim() };
    });
  return (
    <details>
      <summary>Bulk sending and reusable forms</summary>
      <VStack gap={3}>
        {error}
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
              onClick={() => {
                if (
                  confirm("Send " + recipients.length + " individual requests?")
                )
                  void run(async () => {
                    const revision = await save();
                    await api(path + "batch", { revision, key, recipients });
                    go("Documents");
                  });
              }}
            >
              Send individual requests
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
              onClick={() => {
                if (
                  confirm(
                    "Publish this version and replace any previous form link?",
                  )
                )
                  void run(async () => {
                    const revision = await save();
                    const { token } = await api<{ token: string }>(
                      path + "form",
                      { revision },
                    );
                    share(location.origin + "/#/form/" + token);
                  });
              }}
            >
              Publish form
            </button>
          </>
        ) : (
          <p>
            Choose one signer and clear the individual access code to enable
            these options.
          </p>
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
