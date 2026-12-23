import { verifyFiles } from "./evidence.js";
import { deliverMailbox, documentMail } from "./mailboxes.js";
import { createHmac, randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import {
  decrypt,
  mac,
  encrypt,
  equal,
  link,
  log,
  one,
  rows,
  smtp,
  tx,
  type DB,
  type Doc,
} from "./db.js";
type Outgoing = {
  id: string;
  doc: string;
  email: string;
  kind: string;
  payload: string;
  dedup: string | null;
};
function authenticate(job: Outgoing, grant?: string) {
  return mac(
    JSON.stringify([
      "ownvero_sign:delivery:1",
      job.id,
      job.doc,
      job.email,
      job.kind,
      job.payload,
      job.dedup,
      grant ?? null,
    ]),
  );
}
export async function enqueue(
  db: DB,
  id: string,
  email: string,
  kind: string,
  text: string,
  dedup?: string,
  authority?: string,
) {
  if (kind !== "Webhook" && !(await documentMail(db, id))) return;
  const job = {
    id: randomUUID(),
    doc: id,
    email,
    kind,
    payload: encrypt(text),
    dedup: dedup ?? null,
  };
  await db.query(
    "insert into jobs(id,doc,email,kind,payload,dedup,authority) values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing",
    [
      job.id,
      id,
      email,
      kind,
      job.payload,
      job.dedup,
      authenticate(job, authority),
    ],
  );
}
export async function notify(
  db: DB,
  d: Doc,
  index: number,
  nonce: string,
  reminder = false,
) {
  const p = d.draft.parties[index];
  await enqueue(
    db,
    d.id,
    p.email,
    reminder
      ? "Reminder"
      : p.role === "approver"
        ? "Review request"
        : "Signature request",
    [
      p.name + ",",
      "Please " +
        (p.role === "approver" ? "review" : "sign") +
        " “" +
        d.draft.title +
        "”.",
      d.draft.note,
      link(nonce),
      "This link is personal. Do not forward it.",
    ].join("\n\n"),
    undefined,
    nonce,
  );
}
export async function webhook(db: DB, id: string, event: string) {
  if (process.env.WEBHOOK_URL && process.env.WEBHOOK_SECRET)
    await enqueue(
      db,
      id,
      "Operator",
      "Webhook",
      JSON.stringify({ id, event, time: new Date().toISOString() }),
    );
}
async function sweep(db: DB) {
  await db.query(
    "delete from rate_windows where bucket in (select bucket from rate_windows where until_at<now() limit 500 for update skip locked)",
  );
  await db.query("delete from copy_grants where expires<now()");
  await db.query(`with eligible as (
 select d.id from docs d where d.erase_at<=now() and not d.hold and d.parent is null
 and d.status in ('Voided','Declined','Expired','Completed','Draft')
 and not exists(select 1 from docs related where related.parent=d.id)
 and not exists(select 1 from legacy_archive a where a.doc=d.id)
 and not exists(select 1 from forms f where f.doc=d.id)
 limit 10 for update skip locked
 ), removed as (delete from docs where id in (select id from eligible) returning org,id)
 insert into erasures(org,doc) select org,id from removed`);
  await db.query(
    "delete from sessions where expires<now() or seen<now()-interval '1 hour'",
  );
  await db.query("delete from invites where expires<now()");
  await db.query("delete from forms where expires<now()");
  const docs = await rows<Doc>(
    db,
    `select * from docs where status in ('In progress','In review','Approved') and (expires<=now() or next_reminder<=now()) limit 10 for update skip locked`,
  );
  for (const d of docs) {
    if (d.expires <= new Date()) {
      await db.query(
        "update docs set status='Expired',updated=now() where id=$1",
        [d.id],
      );
      await db.query("update decisions set nonce=null where doc=$1", [d.id]);
      await log(db, d.id, "Scheduler", "Expired");
    } else {
      for (const r of await rows(
        db,
        "select * from decisions where doc=$1 and nonce is not null",
        [d.id],
      ))
        await notify(db, d, Number(r.idx), r.nonce, true);
      await db.query(
        "update docs set next_reminder=now()+make_interval(days=>$2) where id=$1",
        [d.id, d.draft.remind],
      );
    }
  }

  for (const t of await rows(
    db,
    `select t.id,t.doc,t.title,t.assigned from tasks t join docs d on d.id=t.doc where not done and not notified and due<=current_date and exists(select 1 from members m where m.org=d.org and m.email=t.assigned and not m.suspended) and ($1::boolean or exists(select 1 from mailboxes b where b.org=d.org)) limit 25 for update of t skip locked`,
    [smtp],
  )) {
    await enqueue(
      db,
      t.doc,
      t.assigned,
      "Obligation due",
      t.title,
      "task" + t.id,
    );
    await db.query("update tasks set notified=true where id=$1", [t.id]);
  }
  for (const t of await rows(
    db,
    `
    select t.doc,t.title,step.email,'escalate:'||t.id::text||':'||step.n as dedup
    from tasks t join docs d on d.id=t.doc
    cross join lateral unnest(t.escalate) with ordinality as step(email,n)
    join members m on m.org=d.org and m.email=step.email and not m.suspended
    where not t.done and t.due<current_date and t.due+step.n::integer<=current_date
      and ($1::boolean or exists(select 1 from mailboxes b where b.org=d.org))
      and not exists(select 1 from jobs where dedup='escalate:'||t.id::text||':'||step.n)
    order by t.due,step.n limit 25 for update of t skip locked`,
    [smtp],
  )) {
    await enqueue(db, t.doc, t.email, "Overdue obligation", t.title, t.dedup);
  }
  for (const d of await rows(
    db,
    `select d.id,d.draft->>'title' as title,d.terms->>'end' as enddate,m.email from docs d join members m on m.id=d.owner where not m.suspended and d.status='Completed' and d.archived is null and ($1::boolean or exists(select 1 from mailboxes b where b.org=d.org)) and nullif(d.terms->>'end','')::date between current_date and current_date+(d.terms->>'notice')::int and not exists(select 1 from jobs where dedup='renew'||d.id::text||(d.terms->>'end')) limit 25`,
    [smtp],
  )) {
    await enqueue(
      db,
      d.id,
      d.email,
      "Renewal window",
      d.title + " ends on " + d.enddate,
      "renew" + d.id + d.enddate,
    );
  }
}
// A job must still be authorised when a worker picks it up, including retries.
async function authorised(
  db: DB,
  job: Outgoing & { authority: string | null },
) {
  if (!job.authority || !job.payload) return false;
  let grant: string | undefined;
  if (
    [
      "Reminder",
      "Signature request",
      "Review request",
      "Verification code",
    ].includes(job.kind)
  ) {
    const current = await one(
      db,
      `select r.nonce,case when r.valid>now() then r.otp end as otp
 from decisions r join docs d on d.id=r.doc
 where d.id=$1 and d.status in ('In review','In progress') and d.expires>now()
 and r.at is null and r.attempts<6 and r.nonce is not null and d.draft->'parties'->r.idx->>'email'=$2`,
      [job.doc, job.email],
    );
    grant = job.kind === "Verification code" ? current?.otp : current?.nonce;
    if (!grant) return false;
  } else if (
    [
      "Obligation due",
      "Overdue obligation",
      "Renewal window",
      "Approved",
      "Delegation requested",
    ].includes(job.kind)
  ) {
    const member = await one(
      db,
      `select 1 from docs d join members m on m.org=d.org
 where d.id=$1 and m.email=$2 and not m.suspended and
 (case when $3::text='Obligation due' then exists(select 1 from tasks t where t.doc=d.id and t.assigned=m.email and 'task'||t.id::text=$4 and not t.done)
 when $3='Overdue obligation' then exists(
    select 1 from tasks t cross join lateral unnest(t.escalate) with ordinality as step(email,n)
    where t.doc=d.id and not t.done and step.email=m.email and t.due+step.n::integer<=current_date
    and 'escalate:'||t.id::text||':'||step.n=$4)
 when $3='Renewal window' then d.archived is null and m.id=d.owner and d.status='Completed' and 'renew'||d.id::text||(d.terms->>'end')=$4 and nullif(d.terms->>'end','')::date between current_date and current_date+(d.terms->>'notice')::int
 else m.id=d.owner end)`,
      [job.doc, job.email, job.kind, job.dedup],
    );
    if (!member) return false;
  } else if (job.kind !== "Completed copy" && job.kind !== "Webhook")
    return false;
  return equal(authenticate(job, grant), job.authority);
}
async function deliver() {
  const job = await tx((db) =>
    one<Outgoing & { authority: string | null }>(
      db,
      `update jobs set state='Sending',available=now()+interval '3 minutes', attempts=attempts+1 where id=(select id from jobs where state in ('Queued','Sending','Retry') and available<=now() order by available limit 1 for update skip locked) returning *`,
    ),
  );
  if (!job) return false;
  try {
    if (!(await tx((db) => authorised(db, job)))) {
      await tx((db) =>
        db.query("update jobs set state='Cancelled',payload=null where id=$1", [
          job.id,
        ]),
      );
      return true;
    }
    const text = decrypt(job.payload);
    if (job.kind === "Webhook") {
      const endpoint = new URL(process.env.WEBHOOK_URL || "");
      if (endpoint.protocol !== "https:" || !process.env.WEBHOOK_SECRET)
        throw Error();
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = createHmac("sha256", process.env.WEBHOOK_SECRET)
        .update(job.id + "." + timestamp + "." + text)
        .digest("hex");
      const result = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "ownvero-sign-id": job.id,
          "ownvero-sign-time": timestamp,
          "ownvero-sign-signature": signature,
        },
        body: text,
        signal: AbortSignal.timeout(10000),
      });
      await result.body?.cancel();
      if (!result.ok) throw Error();
    } else {
      const copy =
        job.kind === "Completed copy"
          ? await tx((db) =>
              one<Doc>(
                db,
                "select * from docs where id=$1 and status='Completed'",
                [job.doc],
              ),
            )
          : null;
      if (job.kind === "Completed copy") {
        if (!copy?.final || !copy.proof)
          throw Error("Missing completed agreement");
        verifyFiles(copy);
        if (!copy.draft.parties.some((p) => p.email === job.email))
          throw Error("Unrecognised recipient");
      }
      const message = {
        to: job.email,

        subject: "Ownvero Sign · " + job.kind,
        text,
        messageId: "<" + job.id + "@ownvero-sign.local>",
        attachments: copy
          ? [{ filename: "agreement.pdf", content: copy.final }]
          : [],
      };
      if (!(await deliverMailbox(job.doc, message))) {
        if (!smtp || !process.env.SMTP_URL) throw Error("Mail unavailable");
        const mail = nodemailer.createTransport(process.env.SMTP_URL, {
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        await mail.sendMail({ ...message, from: process.env.MAIL_FROM });
      }
    }
    await tx((db) =>
      db.query("update jobs set state='Delivered',payload=null where id=$1", [
        job.id,
      ]),
    );
  } catch {
    await tx((db) =>
      db.query(
        "update jobs set state=case when attempts>=6 then 'Failed' else 'Retry' end,available=now()+interval '1 minute'*power(2,attempts-1) where id=$1",
        [job.id],
      ),
    );
  }
  return true;
}
export async function tick() {
  const { releaseDue } = await import("./workflow.js");
  await tx(releaseDue);
  await tx(sweep);
  for (let i = 0; i < 20; i++) if (!(await deliver())) break;
}
