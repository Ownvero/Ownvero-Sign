import { assign, taskStatus } from "./obligations.js";
import { enforceApprovalPolicy } from "./policies.js";
import {
  activateRetrieval,
  recoverDecision,
  retrievalKey,
} from "./receipts.js";
import { checkPolicy, authenticateMember } from "./assurance.js";
import { create } from "./drafts.js";
import { mailAvailable } from "./mailboxes.js";
import { randomInt } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import {
  compile,
  consent,
  privateDelivery,
  emailChallenge,
  draftSchema,
  validateReady,
  termsSchema,
  type User,
} from "../shared/model.js";
import { member, respond } from "./auth.js";
import {
  check,
  decisions,
  equal,
  getDoc,
  link,
  log,
  mac,
  one,
  pending,
  Problem,
  rows,
  random,
  sha,
  tx,
  type DB,
  type Doc,
  type Decision,
} from "./db.js";
import { render, complete, validateMark, validateText } from "./pdf.js";
import {
  receipt,
  verifyDecisions,
  commitment,
  proof,
  verifyFiles,
} from "./evidence.js";
import { enqueue, notify, webhook } from "./jobs.js";
export async function links(db: DB, d: Doc, u: User) {
  if (
    privateDelivery(d.draft) ||
    u.role === "viewer" ||
    (u.role !== "owner" && u.id !== d.owner) ||
    !live(d)
  )
    return [];
  verifyFiles(d);
  return (await decisions(db, d.id)).flatMap((r) =>
    r.nonce ? [{ index: r.idx, url: link(r.nonce) }] : [],
  );
}
const pdf = (bytes: Buffer, filename: string) => ({
  bytes,
  filename: filename + ".pdf",
  mime: "application/pdf",
});
const live = (d: Doc) =>
  ["In review", "In progress"].includes(d.status) && d.expires > new Date();
async function activate(db: DB, d: Doc) {
  const all = await decisions(db, d.id);
  for (const i of pending(d, all)) {
    if (all.find((r) => r.idx === i)?.nonce) continue;
    const nonce = random();
    await db.query("update decisions set nonce=$1 where doc=$2 and idx=$3", [
      nonce,
      d.id,
      i,
    ]);
    await notify(db, d, i, nonce);
  }
}
async function send(db: DB, d: Doc, actor: string) {
  await db.query(
    `update docs set status='In progress',sent=now(),updated=now(),next_reminder=now()+make_interval(days=>nullif($2,0)) where id=$1`,
    [d.id, d.draft.remind],
  );
  await log(db, d.id, actor, "Sent", d.digest);
  await activate(db, d);
  await webhook(db, d.id, "sent");
}
export const reviewedHash = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "Review the PDF before sending");
export function confirmReview(reviewed: string, digest: string) {
  check(
    digest === reviewed,
    "The document no longer matches the preview. Reopen it and review again.",
    409,
  );
}
export async function route(db: DB, d: Doc, actor: string, body: unknown) {
  const { revision, codes, reviewed } = z
    .object({
      revision: z.int(),
      reviewed: reviewedHash,
      codes: z.array(z.string().max(64)).default([]),
    })
    .parse(body);
  check(
    d.status === "Draft" && !d.erase_at && revision === d.revision,
    "This draft changed",
    409,
  );
  await checkPolicy(db, d.org, d.draft);
  await db.query("delete from forms where doc=$1", [d.id]);
  const { bytes, pages } = await render(compile(d.draft));
  validateReady(d.draft, pages, await mailAvailable(db, d.org), codes);
  const digest = sha(bytes);
  confirmReview(reviewed, digest);
  const binding = commitment(d.id, digest, d.draft),
    review = d.draft.parties.some((p) => p.role === "approver");
  for (const [i, p] of d.draft.parties.entries()) {
    validateText(p.name);
    if (p.role === "copy") continue;
    const code = codes[i];
    check(
      !code || code.length >= 6,
      "Use at least six characters for each access code",
      400,
    );
    await db.query("insert into decisions(doc,idx,code) values($1,$2,$3)", [
      d.id,
      i,
      code ? mac(d.id + ":" + i + ":" + code) : null,
    ]);
  }
  await db.query(
    `update docs set source=$2,digest=$3,commitment=$4,expires=coalesce($7::timestamptz,now())+make_interval(days=>$5),status=$6,scheduled_for=$7,updated=now() where id=$1`,
    [
      d.id,
      bytes,
      digest,
      binding,
      d.draft.days,
      d.draft.deliverAt ? "Scheduled" : review ? "In review" : "In progress",
      d.draft.deliverAt ?? null,
    ],
  );
  d.digest = digest;
  await enforceApprovalPolicy(db, d, digest);
  await log(db, d.id, actor, "Signing policy", d.draft.assurance ?? "handoff");
  await log(db, d.id, actor, "Locked", binding);
  if (d.draft.deliverAt) {
    await log(
      db,
      d.id,
      actor,
      "Scheduled",
      d.draft.deliverAt + " · " + scheduleTag(d.id, binding, actor),
    );
    return;
  }
  if (review) {
    await log(db, d.id, actor, "Review requested", digest);
    await activate(db, d);
  } else await send(db, d, actor);
}
const scheduleTag = (id: string, binding: string, actor: string) =>
  mac(JSON.stringify(["schedule/v1", id, binding, actor]));

// Scheduled records hold no recipient nonces. Workers compete for the same
// document lock as cancellation and commit activation and mail atomically.
export async function releaseDue(db: DB) {
  const due = await rows<Doc & { scheduled_for: Date }>(
    db,
    "select * from docs where status='Scheduled' and scheduled_for<=now() order by scheduled_for limit 10 for update skip locked",
  );
  for (const d of due) {
    if (d.expires <= new Date()) {
      await db.query(
        "update docs set status='Expired',updated=now() where id=$1",
        [d.id],
      );
      await log(db, d.id, "Scheduler", "Expired");
      continue;
    }
    try {
      verifyFiles(d);
      const all = await decisions(db, d.id);
      await verifyDecisions(db, d, all);
      const original = await one(
        db,
        "select actor, detail from events where doc=$1 and event='Scheduled' order by seq desc limit 1",
        [d.id],
      );
      check(
        d.source &&
          d.digest &&
          d.commitment &&
          d.draft.deliverAt &&
          privateDelivery(d.draft) &&
          Date.parse(d.draft.deliverAt) === d.scheduled_for.getTime() &&
          original &&
          original.detail ===
            d.draft.deliverAt +
              " · " +
              scheduleTag(d.id, d.commitment, original.actor) &&
          all.every((r) => !r.at && !r.nonce),
      );
      check(
        await one(
          db,
          "select id from members where org=$1 and email=$2 and not suspended and role<>'viewer' for share",
          [d.org, original.actor],
        ),
      );
      check(await mailAvailable(db, d.org));
      await checkPolicy(db, d.org, d.draft);
      await enforceApprovalPolicy(db, d, d.digest);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      await db.query(
        "update docs set status='Voided',updated=now() where id=$1",
        [d.id],
      );
      await log(
        db,
        d.id,
        "Scheduler",
        "Scheduled request voided",
        "Check integrity, sender access, policy and mailbox before reissuing.",
      );
      continue;
    }
    if (d.draft.parties.some((p) => p.role === "approver")) {
      await db.query(
        "update docs set status='In review',updated=now() where id=$1",
        [d.id],
      );
      await log(db, d.id, "Scheduler", "Review requested", d.digest);
      await activate(db, d);
    } else await send(db, d, "Scheduler");
  }
}
async function finalise(db: DB, d: Doc, all: Decision[], chain: string) {
  const participants = all.map((r) => {
    check(r.at, "Missing decision", 409);
    return {
      ...d.draft.parties[r.idx],
      at: r.at.toISOString(),
      mark: r.mark,
    };
  });
  const fields = d.draft.fields.flatMap((f, i) => {
    const r = all.find((r) => r.idx === f.party);
    check(r, "Missing recipient", 409);
    if (f.when >= 0 && r.answers[f.when] !== "true") return [];
    const value = f.type === "signature" ? r.mark : r.answers[i];
    return value
      ? [
          {
            ...f,
            value:
              f.type === "attachment"
                ? "Attachment " + sha(value).slice(0, 16)
                : value,
          },
        ]
      : [];
  });
  const { bytes, certificate, sealed } = await complete(d.source, {
    id: d.id,
    title: compile(d.draft).title,
    digest: d.digest,
    chain,
    consent,
    participants,
    fields,
  });
  await log(db, d.id, "Ownvero Sign", "Completed", sha(bytes));
  const evidence = await proof(db, d, bytes, certificate);
  await db.query(
    `update docs set final=$2,certificate=$3,proof=$4,sealed=$5,fingerprint=$6,status='Completed',completed=clock_timestamp(),updated=clock_timestamp() where id=$1`,
    [d.id, bytes, certificate, evidence, sealed, sha(bytes)],
  );
  for (const p of d.draft.parties)
    await enqueue(
      db,
      d.id,
      p.email,
      "Completed copy",
      "The completed agreement is attached.",
    );
  await webhook(db, d.id, "completed");
  return sha(bytes);
}
async function validateAnswers(d: Doc, index: number, raw: unknown) {
  const input = z.record(z.string(), z.string()).parse(raw);
  const answers: Record<string, string> = {};
  for (const [i, f] of d.draft.fields.entries()) {
    if (
      f.party !== index ||
      f.type === "signature" ||
      (f.when >= 0 && answers[f.when] !== "true")
    )
      continue;
    const value = input[i]?.trim() || "";
    check(
      !f.required || (value && !(f.type === "checkbox" && value !== "true")),
      "Complete required fields",
      400,
    );
    if (!value) continue;
    if (f.type === "attachment") {
      check(
        /^data:image\/(png|jpeg);base64,/.test(value),
        "Use a PNG or JPEG attachment",
        400,
      );
      await validateMark(value);
    } else {
      check(
        value.length <= 160 && !/[\n\r]/.test(value),
        "Limit answers to 160 characters",
        400,
      );
      validateText(value);
      if (f.type === "number")
        check(/^-?\d+(\.\d+)?$/.test(value), "Enter a number", 400);
      if (f.type === "date") z.iso.date().parse(value);
      if (f.type === "checkbox") z.enum(["true", "false"]).parse(value);
      if (f.type === "radio" || f.type === "dropdown")
        check(
          f.options
            .split(",")
            .map((s) => s.trim())
            .includes(value),
          "Invalid choice",
          400,
        );
    }
    answers[i] = value;
  }
  check(
    Object.keys(input).every(
      (k) => Object.hasOwn(answers, k) || input[k] === "",
    ),
    "Unassigned field",
    400,
  );
  return answers;
}
async function recipient(
  db: DB,
  action: string,
  body: Record<string, unknown>,
) {
  if (action === "receipt" || action === "retrieve")
    return recoverDecision(db, body.retrieval, action === "retrieve");
  if (action === "copy") {
    const ticket = z
      .string()
      .regex(/^[\w-]{43}$/)
      .parse(body.ticket);
    const claimed = await one(
      db,
      "delete from copy_grants where hashed=$1 and expires>clock_timestamp() returning doc",
      [sha(ticket)],
    );
    check(
      claimed,
      "Download has expired or was already used. Ask the sender for your copy.",
      410,
    );
    const record = await one<Doc>(
      db,
      "select * from docs where id=$1 and status='Completed'",
      [claimed.doc],
    );
    check(record?.final && record.proof, "Completed copy unavailable", 410);
    verifyFiles(record);
    return pdf(record.final, "signed-agreement");
  }
  const [nonce, tag] = z
    .string()
    .regex(/^[\w-]{43}\.[\w-]{43}$/)
    .parse(body.token)
    .split(".");
  const gone = "This link is unavailable, expired or already used.";
  check(equal(tag, mac("sign:" + nonce)), gone, 410);
  const d = await one<Doc>(
    db,
    "select * from docs where id=(select doc from decisions where nonce=$1) for update",
    [nonce],
  );
  check(d && live(d), gone, 410);
  const all = await decisions(db, d.id),
    r = all.find((x) => x.nonce === nonce);
  check(r && !r.at && pending(d, all).includes(r.idx), gone, 410);
  verifyFiles(d);
  const p = d.draft.parties[r.idx];
  const otp = emailChallenge(d.draft, p),
    memberFactor = d.draft.assurance === "member";
  check(d.draft.assurance !== "access" || r.code, "Missing access code", 409);
  check(r.attempts < 6, "Request a fresh link from the sender", 429);
  if (action === "challenge")
    return { code: !!r.code, otp, authenticator: memberFactor };
  if (action === "otp") {
    check(
      otp &&
        (await mailAvailable(db, d.org)) &&
        (!r.requested || Date.now() - r.requested.getTime() > 60000),
      "Wait a minute before requesting another code",
      429,
    );
    const code = randomInt(100000, 1000000).toString();
    await db.query(
      "update decisions set otp=$2,valid=now()+interval '10 minutes',requested=now() where nonce=$1",
      [nonce, mac(nonce + code)],
    );
    await enqueue(
      db,
      d.id,
      p.email,
      "Verification code",
      "Your one-time code is " + code + ". It expires in 10 minutes.",
      undefined,
      mac(nonce + code),
    );
    return { ok: true };
  }
  const incorrectCode =
    (r.code &&
      !equal(
        r.code,
        mac(d.id + ":" + r.idx + ":" + String(body.code || "")),
      )) ||
    (otp &&
      (!r.otp ||
        r.valid <= new Date() ||
        !equal(r.otp, mac(nonce + String(body.otp || "")))));
  const factor =
    !incorrectCode &&
    (!memberFactor ||
      (await authenticateMember(db, d, p, nonce, action, body)));
  if (!factor) {
    await db.query("update decisions set attempts=attempts+1 where nonce=$1", [
      nonce,
    ]);
    return { denied: true };
  }
  await verifyDecisions(db, d, all);
  if (action === "open")
    return {
      retrieval: retrievalKey(nonce),
      factor: typeof factor === "string" ? factor : undefined,
      name: p.name,
      title: compile(d.draft).title,
      role: p.role,
      digest: d.digest,
      fields: d.draft.fields
        .map((f, index) => ({ ...f, index }))
        .filter((f) => f.party === r.idx),
      note: d.draft.note,
      expires: d.expires,
    };
  if (action === "file") return pdf(d.source, "review");
  if (action === "delegate") {
    const proposal = z
      .object({
        name: z.string().trim().min(1).max(90),
        email: z.email().max(200).toLowerCase(),
        consent: z.literal(true),
        digest: z.string(),
      })
      .parse(body);
    check(
      p.role === "signer" &&
        proposal.digest === d.digest &&
        !d.draft.parties.some((person) => person.email === proposal.email),
      "Choose a new signer",
      400,
    );
    await db.query(
      "insert into delegation(doc,idx,name,email) values($1,$2,$3,$4)",
      [d.id, r.idx, proposal.name, proposal.email],
    );
    await db.query(
      "update docs set status='Voided',updated=now() where id=$1",
      [d.id],
    );
    await db.query("update decisions set nonce=null where doc=$1", [d.id]);
    await log(
      db,
      d.id,
      p.email,
      "Requested delegation",
      JSON.stringify(proposal),
    );
    const owner = await one(
      db,
      "select email from members where id=$1 and not suspended",
      [d.owner],
    );
    if (owner)
      await enqueue(
        db,
        d.id,
        owner.email,
        "Delegation requested",
        d.draft.title + " requires review. This request was voided.",
      );
    return { status: "Voided" };
  }
  if (action === "decline") {
    await db.query(
      "update docs set status='Declined',updated=now() where id=$1",
      [d.id],
    );
    await db.query("update decisions set nonce=null where doc=$1", [d.id]);
    await log(
      db,
      d.id,
      p.email,
      "Declined",
      z.string().trim().min(1).max(300).parse(body.reason),
    );
    return { status: "Declined" };
  }
  check(action === "act", "Unknown action", 404);
  check(body.consent === consent, "Consent is required", 400);
  check(body.digest === d.digest, "Document changed", 409);
  const mark = z.string().parse(body.mark);
  await validateMark(mark);
  const answers = await validateAnswers(d, r.idx, body.answers);
  const at = new Date();
  const { retrieval, hash, binding } = activateRetrieval(
    nonce,
    body.retrieval,
    d,
    r.idx,
    at,
  );
  await db.query(
    "update decisions set mark=$2,answers=$3,at=$4,nonce=null,otp=null,code=null,retrieval_hash=$5,retrieval_tag=$6 where nonce=$1",
    [nonce, mark, answers, at, hash, binding],
  );
  const chain = await log(
    db,
    d.id,
    p.email,
    p.role === "approver"
      ? "Approved"
      : p.role === "witness"
        ? "Witnessed"
        : "Signed",
    JSON.stringify({
      digest: d.digest,
      consent,
      at,
      receipt: receipt(d, r.idx, at, mark, answers),
      mark: sha(mark),
      answers: sha(JSON.stringify(answers)),
      auth: [
        r.code ? "access code" : "",
        otp ? "email OTP" : "",
        memberFactor ? "member authenticator" : "",
        "personal link",
      ].filter(Boolean),
    }),
  );
  const updated = await decisions(db, d.id),
    next = pending(d, updated);
  if (!next.length) {
    const fingerprint = await finalise(db, d, updated, chain);
    const download = random();
    await db.query("insert into copy_grants(doc,hashed) values($1,$2)", [
      d.id,
      sha(download),
    ]);
    return { status: "Completed", download, fingerprint, retrieval };
  } else if (
    p.role === "approver" &&
    d.draft.parties[next[0]].role !== "approver"
  ) {
    await db.query(
      "update docs set status='Approved',updated=now() where id=$1",
      [d.id],
    );
    const owner = await one(
      db,
      "select email from members where id=$1 and not suspended",
      [d.owner],
    );
    if (owner)
      await enqueue(
        db,
        d.id,
        owner.email,
        "Approved",
        d.draft.title + " is ready to send.",
      );
  } else await activate(db, d);
  return { status: "Recorded", retrieval };
}
export function workflow(app: Express) {
  app.post(
    "/api/preview",
    member("edit", async (_db, _u, req) =>
      pdf(
        (await render(compile(draftSchema.parse(req.body)))).bytes,
        "preview",
      ),
    ),
  );
  app.post("/api/recipient/:action", async (req, res) => {
    const data = await tx((db) =>
      recipient(db, String(req.params.action), req.body),
    );
    if ("denied" in data)
      return res.status(403).json({ error: "Invalid or expired code" });
    respond(res, data);
  });
  app.get(
    "/api/documents/:id/attachment/:index",
    member("read", async (db, u, req) => {
      const d = await getDoc(db, u, z.uuid().parse(req.params.id));
      verifyFiles(d);
      const i = z.coerce.number().int().min(0).parse(req.params.index),
        field = d.draft.fields[i];
      check(
        d.proof && field?.type === "attachment",
        "Attachment unavailable",
        404,
      );
      const all = await decisions(db, d.id);
      await verifyDecisions(db, d, all);
      const data = all.find((r) => r.idx === field.party)?.answers[i];
      check(data, "Attachment unavailable", 404);
      const ext = data.startsWith("data:image/png") ? "png" : "jpeg";
      return {
        bytes: Buffer.from(data.split(",")[1], "base64"),
        filename: "attachment-" + i + "." + ext,
        mime: "image/" + ext,
      };
    }),
  );
  app.get(
    "/api/documents/:id/file/:kind",
    member("read", async (db, u, req) => {
      const d = await getDoc(db, u, z.uuid().parse(req.params.id));
      verifyFiles(d);
      const kind = z
        .enum(["source", "final", "certificate", "proof", "legacy"])
        .parse(req.params.kind);
      if (d.final && !d.proof) {
        const record = await one(
          db,
          "select manifest->'envelope'->>'evidence_sha256' as evidence from legacy_archive where doc=$1 and org=$2",
          [d.id, u.org],
        );
        check(
          record && record.evidence === sha(d.certificate),
          "Archive integrity check failed",
          409,
        );
      }
      if (kind === "legacy") {
        const archive = await one(
          db,
          "select manifest from legacy_archive where doc=$1 and org=$2",
          [d.id, u.org],
        );
        check(archive && u.role === "owner");
        return archive.manifest;
      }
      check(d[kind], "File not available", 404);
      if (kind === "proof") return d.proof;
      return pdf(d[kind], kind);
    }),
  );
  app.post(
    "/api/documents/:id/:action",
    member("edit", async (db, u, req) => {
      const id = z.uuid().parse(req.params.id),
        d = await getDoc(db, u, id),
        action = req.params.action;
      check(!(d.final && !d.proof), "Archives are read-only", 409);
      if (action === "accept-delegate") {
        const proposal = await one<{
          idx: number;
          name: string;
          email: string;
        }>(
          db,
          "select idx,name,email from delegation where id=$1 and doc=$2 and accepted is null",
          [z.uuid().parse(req.body.request), id],
        );
        check(
          proposal && d.status === "Voided",
          "This proposal is unavailable",
          409,
        );
        const original = d.draft.parties[proposal.idx];
        d.draft.parties[proposal.idx] = {
          ...original,
          email: proposal.email,
          name: proposal.name,
        };
        const child = await create(db, u, { draft: d.draft, parent: id });
        await db.query("update delegation set accepted=$2 where doc=$1", [
          id,
          child.id,
        ]);
        await log(db, id, u.email, "Delegation accepted", child.id);
        return child;
      }
      if (action === "route") await route(db, d, u.email, req.body);
      else if (action === "send") {
        check(
          d.status === "Approved" && d.expires > new Date(),
          "Approval required or document expired",
          409,
        );
        verifyFiles(d);
        confirmReview(reviewedHash.parse(req.body.reviewed), d.digest);
        await checkPolicy(db, d.org, d.draft);
        if (privateDelivery(d.draft))
          check(
            await mailAvailable(db, d.org),
            "Restore the mailbox before release.",
            409,
          );
        await verifyDecisions(db, d, await decisions(db, id));
        await enforceApprovalPolicy(db, d, d.digest);
        await send(db, d, u.email);
      } else if (action === "void") {
        check(
          live(d) || d.status === "Approved" || d.status === "Scheduled",
          "Cannot void",
          409,
        );
        await db.query(
          "update docs set status='Voided',updated=now() where id=$1",
          [id],
        );
        await db.query("update decisions set nonce=null where doc=$1", [id]);
        await log(db, id, u.email, "Voided");
      } else if (action === "remind" || action === "resend") {
        check(live(d), "No active recipient", 409);
        for (const r of await decisions(db, id)) {
          if (!r.nonce) continue;
          const nonce = action === "resend" ? random() : r.nonce;
          if (action === "resend")
            await db.query(
              "update decisions set nonce=$1,otp=null,attempts=0,requested=null where doc=$2 and idx=$3",
              [nonce, id, r.idx],
            );
          await notify(db, d, r.idx, nonce, true);
        }
        await log(
          db,
          id,
          u.email,
          action === "resend" ? "Reissued links" : "Reminded",
        );
      } else if (action === "terms") {
        check(
          d.status === "Completed",
          "Only completed agreements have this action",
          409,
        );
        const terms = termsSchema.parse(req.body);
        check(
          !terms.end || terms.end >= terms.effective,
          "Check the agreement dates",
          400,
        );
        await db.query("update docs set terms=$2,updated=now() where id=$1", [
          id,
          terms,
        ]);
        await log(db, id, u.email, "Updated terms", JSON.stringify(terms));
      } else if (action === "comment") {
        await log(
          db,
          id,
          u.email,
          "Comment",
          z.string().trim().min(1).max(1500).parse(req.body.text),
        );
      } else if (action === "erase" || action === "cancel-erasure") {
        check(u.role === "owner");
        check(
          !d.hold &&
            !d.parent &&
            ["Voided", "Declined", "Expired", "Completed", "Draft"].includes(
              d.status,
            ),
          "Active, related or held records cannot be erased",
          409,
        );
        check(
          !(await one(db, "select id from docs where parent=$1", [d.id])),
          "Related records must be retained",
          409,
        );
        check(
          action === "cancel-erasure" || req.body.confirm === id,
          "Confirm the record identifier",
          400,
        );
        await db.query(
          "update docs set erase_at=case when $2 then now()+interval '30 days' else null end where id=$1",
          [id, action === "erase"],
        );
        await log(
          db,
          id,
          u.email,
          action === "erase"
            ? "Scheduled erasure in 30 days"
            : "Cancelled erasure",
        );
      } else if (action === "hold") {
        check(u.role === "owner");
        await db.query(
          "update docs set erase_at=null,hold=not hold where id=$1",
          [id],
        );
        await log(db, id, u.email, d.hold ? "Released hold" : "Placed on hold");
      } else if (action === "task") {
        await assign(db, d, u, req.body);
      } else if (action === "toggle" || action === "stop-repeat") {
        await taskStatus(db, d, u, req.body, action === "stop-repeat");
      } else check(false, "Action unavailable", 404);
      return { ok: true };
    }),
  );
  app.post(
    "/api/assets",
    member("edit", async (db, u, req) => {
      const { kind, name, data } = z
        .strictObject({
          kind: z.enum(["template", "view", "contact", "clause"]),
          name: z.string().trim().min(1).max(140),
          data: z.string().max(8000000),
        })
        .parse(req.body);
      if (kind === "template") draftSchema.parse(JSON.parse(data));
      if (kind === "contact") z.email().parse(data);
      return one(
        db,
        "insert into assets(org,kind,name,data) values($1,$2,$3,$4) returning id",
        [u.org, kind, name, data],
      );
    }),
  );
  app.post(
    "/api/assets/:id/remove",
    member("edit", async (db, u, req) => {
      check(
        (
          await db.query("delete from assets where org=$1 and id=$2", [
            u.org,
            z.uuid().parse(req.params.id),
          ])
        ).rowCount,
        "Item not found",
        404,
      );
      return {};
    }),
  );
}
