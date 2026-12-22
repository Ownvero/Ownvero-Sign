import { useState } from "react";
import { CheckCircle2, Download, FileCheck2, ShieldCheck } from "lucide-react";
import { VStack } from "@astryxdesign/core/Stack";
import { Dialog, api, request, Primary, useAction } from "./ui";
import { verifyExport, pack, type Proof, type Files } from "./check";
import { saveFile, sha256 } from "./download";

type Outcome = {
  proof: Proof;
  files: Files;
  result: Awaited<ReturnType<typeof verifyExport>>;
};
export function Verify({ id }: { id: string }) {
  const [open, modal] = useState(false),
    [data, set] = useState<Outcome>(),
    [local, match] = useState("");
  const { run, busy, error } = useAction();
  const path = "documents/" + id + "/file/";
  const verify = () =>
    void run(async () => {
      modal(true);
      set(undefined);
      match("");
      const { publicKey, previous } = await api<{
        publicKey: string;
        previous: string[];
      }>("public-key");
      const proof = await api<Proof>(path + "proof");
      const get = async (kind: string) =>
        (await request(path + kind)).arrayBuffer();
      const [source, final, certificate] = await Promise.all([
        get("source"),
        get("final"),
        get("certificate"),
      ]);
      const files = { source, final, certificate };
      const result = await verifyExport(id, proof, publicKey, files, previous);
      set({ proof, files, result });
    });
  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={verify}
        disabled={busy}
      >
        <FileCheck2 /> Verify files
      </button>
      {open && (
        <Dialog
          title="Verify this agreement"
          close={() => {
            modal(false);
            set(undefined);
          }}
        >
          <VStack gap={4}>
            {error}
            {!data && busy && (
              <p role="status">
                Checking file fingerprints and the installation signature…
              </p>
            )}
            {!data && !busy && (
              <button className="secondary" type="button" onClick={verify}>
                Try again
              </button>
            )}
            {data && (
              <>
                <section className="checked">
                  <ShieldCheck />
                  <section>
                    <h2>All three files match</h2>
                    <p>
                      This browser checked the signature against a key trusted
                      by this installation. The signed history contains{" "}
                      {data.result.events.length} events through completion.
                    </p>
                  </section>
                </section>
                <section>
                  <details className="hash-detail">
                    <summary>
                      <CheckCircle2 /> Evidence key fingerprint
                    </summary>
                    <code>sha256:{data.result.pin}</code>
                    <small>
                      Check this fingerprint against your administrator’s
                      independent record.
                    </small>
                  </details>
                  {(["source", "final", "certificate"] as const).map(
                    (name, i) => (
                      <details key={name} className="hash-detail">
                        <summary>
                          <CheckCircle2 />{" "}
                          {
                            [
                              "Approved original",
                              "Signed PDF",
                              "Audit certificate",
                            ][i]
                          }
                        </summary>
                        <code>{data.result[name]}</code>
                      </details>
                    ),
                  )}
                </section>
                <label className="input">
                  Compare a PDF
                  <input
                    type="file"
                    disabled={busy}
                    accept="application/pdf"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      match("");
                      void run(async () => {
                        if (file.size > 100_000_000)
                          throw Error("Choose a PDF under 100 MB.");
                        const hash = await sha256(await file.arrayBuffer());
                        match(
                          hash === data.result.final
                            ? "Exact match to the signed PDF"
                            : hash === data.result.source
                              ? "Exact match to the approved original"
                              : hash === data.result.certificate
                                ? "Exact match to the audit certificate"
                                : "No match to any of the three files",
                        );
                      });
                    }}
                  />
                </label>
                {local ? (
                  <p
                    role="status"
                    className={local.startsWith("No") ? "error" : "ok-line"}
                  >
                    {local}
                  </p>
                ) : (
                  <small>
                    Your comparison file stays on this device. Only its
                    fingerprint is checked.
                  </small>
                )}
                <Primary
                  label="Download evidence pack"
                  busy={busy}
                  icon={<Download />}
                  action={() =>
                    void run(async () =>
                      saveFile(
                        await pack(data.proof, data.files),
                        "Ownvero Sign-" + id.slice(0, 8) + ".zip",
                      ),
                    )
                  }
                />
                <small>
                  This check covers file integrity. Validate the installation
                  key independently and check any certificate trust in a PDF
                  reader. The pack contains private records.
                </small>
              </>
            )}
          </VStack>
        </Dialog>
      )}
    </>
  );
}
