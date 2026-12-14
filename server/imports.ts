import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import { member } from "./auth.js";
import { check, equal, getDoc, log, mac, one, rows, sha } from "./db.js";
import { imageSize } from "./image-header.js";
import { ImageQueue } from "./image-process.js";
import { parse } from "./parser.js";

const inputSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .refine((s) => !/[\\/]/u.test(s) && !/[\p{Cc}\p{Cf}]/u.test(s)),
  kind: z.enum(["pdf", "docx"]),
  revision: z.int().positive(),
  content: z.string().max(21_333_336).min(4),
});
const dimension = z.number().min(150).max(2400);
const outputSchema = z.union([
  z.strictObject({ preserve: z.literal(true) }),
  z.strictObject({ text: z.string().min(1).max(80_000) }),
  z.strictObject({
    pages: z
      .array(
        z.strictObject({
          text: z.string().max(80_000),
          width: dimension,
          height: dimension,
          image: z
            .string()
            .max(6_000_000)
            .startsWith("data:image/jpeg;base64,"),
        }),
      )
      .min(1)
      .max(45),
  }),
]);
const queue = new ImageQueue();
async function convert(bytes: Buffer, kind: "pdf" | "docx") {
  return queue.run(async () => {
    const raw = await parse(bytes, kind);
    try {
      const result = outputSchema.parse(JSON.parse(raw.toString("utf8")));
      if ("preserve" in result) return result;
      if (kind === "pdf" && "pages" in result) {
        for (const page of result.pages) {
          const image = Buffer.from(
            page.image.slice("data:image/jpeg;base64,".length),
            "base64",
          );
          imageSize(image, "jpeg", 1551 * 1551, 1551);
          if (
            page.image !==
            "data:image/jpeg;base64," + image.toString("base64")
          )
            throw Error();
        }
      } else if (kind !== "docx" || !("text" in result)) throw Error();
      return result;
    } catch {
      throw new RangeError("The import could not be verified.");
    }
  });
}

type Original = {
  id: string;
  revision: number;
  name: string;
  kind: "pdf" | "docx";
  sha: string;
  preserved: boolean;
};
const columns = "id, revision, name, kind, sha, preserved";
const bind = (doc: string, o: Original) =>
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
function authenticate(
  doc: string,
  o: Original & { authority: string; bytes: Buffer },
) {
  check(
    equal(o.authority, bind(doc, o)) && o.sha === sha(o.bytes),
    "Original failed integrity checks",
    409,
  );
}

export function imports(app: Express) {
  const path = "/api/documents/:id/originals";
  app.get(
    path,
    member("edit", async (db, u, req) => {
      const { id } = await getDoc(db, u, z.uuid().parse(req.params.id));
      return rows<Original>(
        db,
        "select " + columns + " from originals where doc=$1 order by created",
        [id],
      );
    }),
  );
  app.get(
    path + "/:original",
    member("edit", async (db, u, req) => {
      const { id } = await getDoc(db, u, z.uuid().parse(req.params.id));
      const o = await one<Original & { bytes: Buffer; authority: string }>(
        db,
        "select * from originals where doc=$1 and id=$2",
        [id, z.uuid().parse(req.params.original)],
      );
      check(o, "Original unavailable", 404);
      authenticate(id, o);
      return {
        bytes: o.bytes,
        mime: "application/octet-stream",
        filename: "original-" + o.id + "." + o.kind,
      };
    }),
  );
  app.post(
    path,
    member("edit", async (db, u, req) => {
      const { id, status, revision } = await getDoc(
        db,
        u,
        z.uuid().parse(req.params.id),
      );
      const input = inputSchema.parse(req.body);
      check(
        status === "Draft" && revision === input.revision,
        "Reopen your saved draft before importing.",
        409,
      );
      const { name, kind } = input;
      const bytes = Buffer.from(input.content, "base64");
      check(
        bytes.length <= (kind === "pdf" ? 16_000_000 : 10_000_000) &&
          bytes.toString("base64") === input.content &&
          name.toLowerCase().endsWith("." + kind),
        "Choose a valid PDF or DOCX within the size limit.",
        400,
      );
      const digest = sha(bytes);
      const prior = await one<Original & { bytes: Buffer; authority: string }>(
        db,
        "select * from originals where doc=$1 and sha=$2",
        [id, digest],
      );
      if (prior) authenticate(id, prior);
      else {
        const total = await one(
          db,
          "select count(*) as files, coalesce(sum(octet_length(bytes)),0) as size from originals where doc=$1",
          [id],
        );
        check(
          Number(total.files) < 30 &&
            Number(total.size) + bytes.length <= 64_000_000,
          "Keep originals below 30 files and 64 MB per document.",
          400,
        );
      }
      const conversion = await convert(bytes, kind);
      const preserved = "preserve" in conversion;
      const original: Original = {
        id: prior?.id ?? randomUUID(),
        revision: prior?.revision ?? revision,
        name: prior?.name ?? name,
        kind,
        sha: digest,
        preserved,
      };
      if (prior)
        check(
          prior.preserved === preserved,
          "The original requires a new review.",
          409,
        );
      else {
        await db.query(
          "insert into originals(id,doc,revision,name,kind,sha,bytes,preserved,authority) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [
            original.id,
            id,
            revision,
            name,
            kind,
            digest,
            bytes,
            preserved,
            bind(id, original),
          ],
        );
        await log(
          db,
          id,
          u.email,
          preserved ? "Preserved original only" : "Retained original",
          kind.toUpperCase() +
            " · " +
            digest +
            " · before revision " +
            (revision + 1),
        );
      }
      return { original, ...conversion };
    }),
  );
}
