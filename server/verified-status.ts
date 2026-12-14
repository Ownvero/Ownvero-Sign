import type { Request } from "express";
import { z } from "zod";
import type { User } from "../shared/model.js";
import { check, decisions, getDoc, one, type DB } from "./db.js";
import { audit, verifyDecisions, verifyFiles } from "./evidence.js";

// Never include free text, service keys or participant metadata in the
// status projection, even for owner keys.
export async function verifiedStatus(db: DB, user: User, req: Request) {
  const id = z.uuid().parse(req.params.id);
  const d = await getDoc(db, user, id);
  const status = z
    .enum([
      "Draft",
      "In review",
      "Approved",
      "In progress",
      "Scheduled",
      "Completed",
      "Declined",
      "Voided",
      "Expired",
    ])
    .parse(d.status);
  let evidence = "none";
  if (status === "Completed") {
    check(d.source && d.final && d.certificate, "Missing completed files", 409);
    verifyFiles(d);
    if (d.proof) {
      check(d.commitment, "Missing signing commitment", 409);
      const proof = JSON.parse(d.proof.payload);
      const events = await audit(db, id);
      const last = proof.events?.at(-1);
      check(
        proof.source === d.digest &&
          last?.event === "Completed" &&
          last.hash === events[proof.events.length - 1]?.hash,
        "Completion event mismatch",
        409,
      );
      await verifyDecisions(db, d, await decisions(db, id));
      evidence = "v2-verified";
    } else {
      check(
        await one(db, "select 1 from legacy_archive where org=$1 and doc=$2", [
          user.org,
          id,
        ]),
        "Missing V2 evidence",
        409,
      );
      evidence = "v1-archive";
    }
  } else check(!d.final && !d.proof, "Inconsistent document state", 409);
  return {
    id,
    status,
    revision: d.revision,
    evidence,
    finalSha256: d.fingerprint ?? null,
  };
}
