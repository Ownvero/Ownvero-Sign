import { check, equal, mac, sha } from "./db.js";

export type Original = {
  id: string;
  revision: number;
  name: string;
  kind: "pdf" | "docx";
  sha: string;
  preserved: boolean;
};

export const bind = (doc: string, o: Original) =>
  mac(
    "original:" +
      JSON.stringify([
        doc,
        o.id,
        o.revision,
        o.name,
        o.kind,
        o.sha,
        o.preserved,
      ]),
  );
export function authenticate(
  doc: string,
  o: Original & { authority: string; bytes: Buffer },
) {
  check(
    equal(o.authority, bind(doc, o)) && o.sha === sha(o.bytes),
    "Original failed integrity checks",
    409,
  );
}
