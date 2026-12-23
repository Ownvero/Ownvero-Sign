import { sign } from "node:crypto";
import { z } from "zod";
import { compile, consent } from "../shared/model.js";
import {
  check,
  decisions,
  equal,
  mac,
  one,
  random,
  sha,
  type DB,
  type Doc,
} from "./db.js";
import { verifyFiles, verifyDecisions } from "./evidence.js";
import { signingKey } from "./keys.js";

const credential = z.string().regex(/^[\w-]{43}\.[\w-]{43}$/);
const offer = (nonce: string, secret: string) =>
  mac("receipt/v1:" + nonce + ":" + secret);

// The browser can save this key before submitting. Only the key returned with a
// successful decision is activated. An earlier preview cannot recover a copy.
export function retrievalKey(nonce: string) {
  const secret = random();
  return secret + "." + offer(nonce, secret);
}

const bind = (d: Doc, index: number, at: Date, hash: string, text: string) =>
  mac(
    JSON.stringify([
      "participant/v1",
      d.id,
      d.commitment,
      index,
      at.toISOString(),
      hash,
      text,
    ]),
  );

export function activateRetrieval(
  nonce: string,
  raw: unknown,
  d: Doc,
  index: number,
  at: Date,
) {
  const retrieval = credential.parse(raw ?? retrievalKey(nonce));
  const [secret, tag] = retrieval.split(".");
  check(equal(tag, offer(nonce, secret)), "Reopen the signing request.", 400);
  const hash = sha(retrieval);
  return { retrieval, hash, binding: bind(d, index, at, hash, consent) };
}

const unavailable =
  "This private key is unavailable, expired or has not been activated.";
export async function recoverDecision(db: DB, raw: unknown, download: boolean) {
  const hash = sha(credential.parse(raw));
  const d = await one<Doc & { idx: number; retrieval_tag: string }>(
    db,
    `select d.*, r.idx, r.retrieval_tag from docs d join decisions r on r.doc=d.id
     where r.retrieval_hash=$1 and r.at is not null and
     ((d.status='Completed' and d.completed + interval '30 days'>clock_timestamp()) or
     (d.status in ('In review','Approved','In progress') and d.expires>clock_timestamp()))
     for update of d`,
    [hash],
  );
  check(d?.retrieval_tag, unavailable, 410);
  verifyFiles(d);
  const all = await decisions(db, d.id),
    decision = all.find((r) => r.idx === d.idx);
  const recorded = await verifyDecisions(db, d, all);
  const person = d.draft.parties[d.idx];
  const event = recorded.find((e) => e.actor === person.email);
  check(event, unavailable, 410);
  const accepted = JSON.parse(event.detail).consent;
  check(
    decision?.at &&
      equal(bind(d, d.idx, decision.at, hash, accepted), d.retrieval_tag),
    unavailable,
    410,
  );
  if (d.draft.assurance === "member")
    check(
      await one(
        db,
        "select id from members where org=$1 and email=$2 and not suspended and mfa is not null",
        [d.org, person.email],
      ),
      unavailable,
      410,
    );
  let expires = d.expires;
  const completed = d.status === "Completed";
  if (completed) {
    check(d.proof && d.final, "Completion evidence unavailable", 409);
    const event = JSON.parse(d.proof.payload).events.at(-1);
    check(
      event?.event === "Completed" && event.detail === d.fingerprint,
      "Completion evidence mismatch",
      409,
    );
    expires = new Date(Date.parse(event.at) + 30 * 86400000);
    check(expires > new Date(), unavailable, 410);
  }
  if (download) {
    check(completed, "The agreement is awaiting other decisions.", 409);
    return {
      bytes: d.final,
      filename: "signed-agreement.pdf",
      mime: "application/pdf",
    };
  }
  // Return only this participant's attestation, never internal comments,
  // the full audit trail or another recipient's private information.
  const payload = JSON.stringify({
    type: "Ownvero-Sign/decision/v1",
    id: d.id,
    title: compile(d.draft).title,
    source: d.digest,
    name: person.name,
    email: person.email,
    role: person.role,
    at: decision.at,
    consent: accepted,
    mark: sha(decision.mark),
    answers: sha(JSON.stringify(decision.answers)),
    state: d.status,
    final: completed ? d.fingerprint : undefined,
    expires,
  });
  const { key, publicKey } = signingKey();
  return {
    payload,
    publicKey,
    signature: sign(null, Buffer.from(payload), key).toString("base64"),
  };
}
