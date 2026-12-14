import { z } from "zod";
import { check, log, one, rows, type DB, type Doc } from "./db.js";
import type { User } from "../shared/model.js";

const member = z.email().toLowerCase();
const obligation = z.strictObject({
  title: z.string().trim().min(1).max(200),
  due: z.iso.date().refine((s) => !s.startsWith("0000-")),
  assigned: member,
  interval: z.int().min(0).max(3650).default(0),
  escalate: z.array(member).max(3).default([]),
});
export async function assign(db: DB, d: Doc, u: User, body: unknown) {
  const t = obligation.parse(body);
  const people = [t.assigned, ...t.escalate];
  check(
    new Set(people).size === people.length,
    "Choose a different member for each escalation stage",
    400,
  );
  check(
    (
      await rows(
        db,
        "select id from members where org=$1 and email=any($2::text[]) and not suspended for share",
        [u.org, people],
      )
    ).length === people.length,
    "Choose active workspace members",
  );
  await db.query(
    "insert into tasks(doc,title,due,assigned,repeat_days,escalate) values($1,$2,$3,$4,$5,$6)",
    [d.id, t.title, t.due, t.assigned, t.interval, t.escalate],
  );
  const details = [
    t.title,
    t.assigned,
    t.due,
    ...(t.interval ? ["Every " + t.interval + " days"] : []),
    ...t.escalate,
  ];
  await log(db, d.id, u.email, "Assigned", details.join(" · "));
}
export async function taskStatus(
  db: DB,
  d: Doc,
  u: User,
  body: unknown,
  stop: boolean,
) {
  const { id } = z.strictObject({ id: z.uuid() }).parse(body);
  const task = await one<{ done: boolean; title: string; repeat_days: number }>(
    db,
    "select done,title,repeat_days from tasks where doc=$1 and id=$2 for update",
    [d.id, id],
  );
  check(task, "Task not found", 404);
  if (stop) {
    check(
      !task.done && task.repeat_days,
      "Choose an open recurring obligation",
      409,
    );
    await db.query("update tasks set repeat_days=0 where id=$1", [id]);
    await log(db, d.id, u.email, "Stopped recurrence", task.title);
    return;
  }
  // A completed recurring occurrence is historical. A duplicate completion
  // cannot reopen it or spawn a second successor under the same row lock.
  if (task.repeat_days && task.done) return;
  await db.query("update tasks set done=not done where id=$1", [id]);
  await log(
    db,
    d.id,
    u.email,
    task.done ? "Task reopened" : "Task completed",
    task.title,
  );
  if (task.repeat_days) {
    const next = await one(
      db,
      `insert into tasks(doc,title,due,assigned,repeat_days,escalate)
      select doc,title,due+repeat_days,assigned,repeat_days,escalate from tasks
      where id=$1 and due+repeat_days <= date '9999-12-31' returning due::text,assigned`,
      [id],
    );
    check(
      next,
      "Stop recurrence before completing the last supported date.",
      409,
    );
    await log(
      db,
      d.id,
      u.email,
      "Scheduled next obligation",
      [task.title, next.assigned, next.due].join(" · "),
    );
  }
}
