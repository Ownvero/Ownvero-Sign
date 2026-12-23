import { useState } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { api, Brand, date, Input, Primary, request, useAction } from "./ui";
import { saveFile, sha256 } from "./download";

type SignedReceipt = { payload: string; publicKey: string; signature: string };

const destination = () => location.origin + "/#/receipt";
function saveKey(retrieval: string) {
  const text = [
    "Private Ownvero Sign retrieval key",
    "Keep this file confidential. Anyone with it can obtain your receipt and completed PDF.",
    "To check your request, open the address below and select this file.",
    destination(),
    retrieval,
  ].join("\n");
  saveFile(new Blob([text], { type: "text/plain" }), "ownvero-sign-private-key.txt");
}

export function PrivateKey({ retrieval }: { retrieval: string }) {
  return (
    <VStack gap={2}>
      <button
        type="button"
        className="secondary"
        onClick={() => saveKey(retrieval)}
      >
        Save private retrieval key
      </button>
      <small>
        Keep it confidential. Anyone with this file can retrieve your decision
        receipt and signed PDF through{" "}
        <a href={destination()} target="_blank" rel="noreferrer">
          Recover a copy
        </a>{" "}
        for 30 days after completion.
      </small>
    </VStack>
  );
}

export function DecisionFiles({
  retrieval,
  fingerprint,
  initial,
}: {
  retrieval: string;
  fingerprint?: string;
  initial?: SignedReceipt;
}) {
  const [receipt, update] = useState(initial),
    [saved, savedCopy] = useState(false);
  const { busy, error, run } = useAction();
  const info = receipt && JSON.parse(receipt.payload);
  const digest = info?.final || fingerprint;
  const check = async () => {
    const data = await api<SignedReceipt>("recipient/receipt", { retrieval });
    update(data);
    return data;
  };
  return (
    <VStack gap={4}>
      {info && (
        <section>
          <h2>{info.title}</h2>
          <p>
            {info.name} · {info.role} · {date(info.at)}
          </p>
          <p>
            {info.state} · Access until {date(info.expires)}
          </p>
        </section>
      )}
      {digest ? (
        <>
          {saved && <output>Signed copy saved</output>}
          <Primary
            label={saved ? "Save another copy" : "Save signed PDF"}
            busy={busy}
            action={() =>
              void run(async () => {
                const file = await (
                  await request("recipient/retrieve", { retrieval })
                ).blob();
                if ((await sha256(await file.arrayBuffer())) !== digest)
                  throw Error(
                    "The signed copy failed its integrity check. Contact the sender.",
                  );
                saveFile(file, "signed-agreement.pdf");
                savedCopy(true);
              })
            }
          />
        </>
      ) : (
        <>
          <p>
            You can retrieve the final PDF after everyone has signed. Save your
            private key to return later.
          </p>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => void run(check)}
          >
            Check for signed PDF
          </button>
        </>
      )}
      <button
        className="secondary"
        type="button"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const data = await check();
            saveFile(
              new Blob([JSON.stringify(data)], { type: "application/json" }),
              "ownvero-sign-receipt.json",
            );
          })
        }
      >
        Save signed receipt
      </button>
      {error}
      {!initial && <PrivateKey retrieval={retrieval} />}
    </VStack>
  );
}

export function RecoverCopy() {
  const [current, set] = useState<{
    retrieval: string;
    receipt: SignedReceipt;
  }>();
  const [secret, type] = useState("");
  const { run, busy, error } = useAction();
  const recover = async (retrieval: string) => {
    if (!/^[\w-]{43}\.[\w-]{43}$/.test(retrieval))
      throw Error("Select the private key file saved from Ownvero Sign.");
    const receipt = await api<SignedReceipt>("recipient/receipt", {
      retrieval,
    });
    set({ retrieval, receipt });
    type("");
  };
  return (
    <article className="gate">
      <VStack gap={5}>
        <Brand />
        <h1>Recover a copy</h1>
        {current ? (
          <>
            <DecisionFiles
              retrieval={current.retrieval}
              initial={current.receipt}
            />
            <button
              className="secondary"
              type="button"
              onClick={() => set(undefined)}
            >
              Close receipt
            </button>
          </>
        ) : (
          <>
            <p>
              Use your private retrieval key to check the status or resume a
              download. This file cannot sign a document.
            </p>
            <Input
              label="Private key file"
              type="file"
              accept=".txt"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.currentTarget.value = "";
                if (file)
                  void run(async () => {
                    if (file.size > 2000)
                      throw Error("Select an Ownvero Sign private key file.");
                    const lines = (await file.text()).trim().split(/\r?\n/);
                    if (lines.at(-2) !== destination())
                      throw Error(
                        "Check that this key belongs to this installation.",
                      );
                    await recover(lines.at(-1) || "");
                  });
              }}
            />
            <Input
              label="Or enter the key"
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => type(e.target.value)}
            />
            <Primary
              action={() => void run(() => recover(secret.trim()))}
              label="Open receipt"
              busy={busy}
              disabled={!secret.trim()}
            />
            {error}
          </>
        )}
      </VStack>
    </article>
  );
}
