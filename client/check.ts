import { sha256 } from "./download.js";
export type Proof = { payload: string; publicKey: string; signature: string };
export type Files = Record<"source" | "final" | "certificate", ArrayBuffer>;
type RecordBody = Record<keyof Files, string> & {
  id: string;
  events: {
    prev: string;
    id: string;
    at: string;
    actor: string;
    event: string;
    detail: string;
    hash: string;
  }[];
};
const bytes = (v: string) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
const encode = (s: string) => new TextEncoder().encode(s);
export async function verifyExport(
  id: string,
  proof: Proof,
  trusted: string,
  files: Files,
  previous: string[] = [],
) {
  const pem = proof.publicKey.replace(
    /-----(?:BEGIN|END) PUBLIC KEY-----|\s/g,
    "",
  );
  const pin = await sha256(bytes(pem).buffer);
  if (proof.publicKey.trim() !== trusted.trim() && !previous.includes(pin))
    throw Error(
      "The installation key has changed. Check the public key with your administrator.",
    );
  const key = await crypto.subtle.importKey(
    "spki",
    bytes(pem),
    "Ed25519",
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      "Ed25519",
      key,
      bytes(proof.signature),
      encode(proof.payload),
    ))
  )
    throw Error("The installation signature could not be verified.");
  const body: RecordBody = JSON.parse(proof.payload);
  if (body.id !== id) throw Error("Evidence belongs to another document.");
  for (const name of ["source", "final", "certificate"] as const)
    if ((await sha256(files[name])) !== body[name])
      throw Error(
        "A file does not match the evidence. Stop and contact your administrator.",
      );
  let last = "";
  for (const event of body.events) {
    const hash = await sha256(
      encode(
        JSON.stringify([
          last,
          id,
          event.at,
          event.actor,
          event.event,
          event.detail,
        ]),
      ).buffer,
    );
    if (event.id !== id || event.prev !== last || event.hash !== hash)
      throw Error("The event sequence is inconsistent.");
    last = hash;
  }
  const end = body.events.at(-1);
  if (end?.event !== "Completed" || end.detail !== body.final)
    throw Error("The final completion record is missing.");
  return { ...body, pin };
}
export async function pack(proof: Proof, files: Files) {
  const { zipSync, strToU8 } = await import("fflate");
  const data: RecordBody = JSON.parse(proof.payload);
  const names = ["source", "final", "certificate"] as const;
  const bundle = zipSync(
    {
      "source.pdf": new Uint8Array(files.source),
      "final.pdf": new Uint8Array(files.final),
      "certificate.pdf": new Uint8Array(files.certificate),
      "proof.json": strToU8(JSON.stringify(proof, null, 2)),
      "public-key.pem": strToU8(proof.publicKey),
      SHA256SUMS: strToU8(
        names.map((n) => data[n] + "  " + n + ".pdf").join("\n") + "\n",
      ),
      "README.txt": strToU8(
        [
          "Ownvero Sign | Evidence through completion",
          data.id,
          "",
          "This pack contains private agreement and audit data. Share only with authorised people.",
          "source.pdf is the version reviewed, final.pdf includes the signatures and certificate.pdf records the decisions.",
          "SHA256SUMS allows file comparisons. The proof is signed by the installation.",
          "Obtain the installation public key separately and compare it to public-key.pem. A key found only in this pack does not establish trust.",
          "From a trusted Ownvero Sign release run the offline Node verifier with an independently authenticated PEM key.",
          "node /path/to/dist/scripts/verify.js trusted-key.pem proof.json source.pdf final.pdf certificate.pdf",
          "Validate any embedded PDF signatures independently. This pack alone cannot establish qualified status.",
        ].join("\n"),
      ),
    },
    { level: 0 },
  );
  return new Blob([Uint8Array.from(bundle).buffer], {
    type: "application/zip",
  });
}
