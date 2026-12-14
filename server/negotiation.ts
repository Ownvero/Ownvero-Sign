import type { Express } from "express";
import { z } from "zod";
import { member } from "./auth.js";
import {
  check,
  getDoc,
  log,
  one,
  origin,
  random,
  rows,
  sha,
  tx,
  type DB,
} from "./db.js";
import { version } from "./drafts.js";
import { draftSchema } from "../shared/model.js";

const turn = z.int().nonnegative(),
  room = z.uuid(),
  revision = z.int().positive();
const comment = z.string().trim().min(1).max(800);
const passage = z
  .string()
  .min(1)
  .max(3000)
  .refine(
    (s) =>
      s.trim() &&
      !/[\uD800-\uDFFF]/u.test(s) &&
      !/[{}[\]]/.test(s) &&
      !s.includes("\0"),
    "Select plain text without variable or asset markers",
  );
const token = z.string().regex(/^[\w-]{43}$/);
const guest = z.union([
  z.strictObject({ token }),
  z.strictObject({ token, comment, turn, proposal: passage.optional() }),
]);
const internal = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("share"),
    revision,
    start: z.int().nonnegative(),
    excerpt: passage,
  }),
  z.strictObject({ action: z.literal("close"), room }),
  z.strictObject({ action: z.literal("reply"), room, turn, comment }),
  z.strictObject({ action: z.literal("accept"), room, turn, revision }),
]);
type Message = {
  turn: number;
  sender: "Guest" | "Team";
  comment: string;
  proposal?: string;
  at: string;
};
type Room = {
  doc: string;
  start_pos: number;
  id: string;
  excerpt: string;
  expires: Date;
  messages: Message[];
};
const active = `select r.id,r.doc,r.start_pos,r.excerpt,r.messages,r.expires from negotiation_rooms r
  join members m on m.id=r.creator join docs d on r.doc=d.id and m.org=d.org
  where r.revision=d.revision and d.status='Draft' and d.erase_at is null
  and not m.suspended and m.role<>'viewer' and r.closed is null and r.expires>clock_timestamp() `;
const gone = "This discussion is closed or the draft has changed.";
const stale = "A message arrived. Review the latest exchange first.";
const changed =
  "The draft changed. Reopen before sharing or accepting a suggestion.";
async function post(
  db: DB,
  r: Room,
  actor: string,
  expected: number,
  message: Omit<Message, "at" | "turn">,
) {
  check(r.messages.length === expected, stale, 409);
  check(expected < 40, "Start another discussion to continue", 409);
  const entry = {
    ...message,
    turn: expected + 1,
    at: new Date().toISOString(),
  };
  r.messages.push(entry);
  await db.query("update negotiation_rooms set messages=$2 where id=$1", [
    r.id,
    JSON.stringify(r.messages),
  ]);
  await log(
    db,
    r.doc,
    actor,
    message.proposal ? "Proposed wording" : "Negotiation comment",
    JSON.stringify({
      room: r.id,
      turn: expected + 1,
      digest: sha(JSON.stringify(entry)),
    }),
  );
}

export function negotiation(app: Express) {
  const path = "/api/documents/:id/room";
  app.get(
    path,
    member("edit", async (db, u, req) => {
      const id = z.uuid().parse(req.params.id);
      const d = await one(
        db,
        "select revision,status from docs where org=$1 and id=$2",
        [u.org, id],
      );
      check(d, "Document not found", 404);
      return {
        ...d,
        rooms: await rows(
          db,
          active + "and r.doc=$1 and d.org=$2 order by r.expires desc",
          [id, u.org],
        ),
      };
    }),
  );
  app.post(
    path,
    member("edit", async (db, u, req) => {
      const d = await getDoc(db, u, z.uuid().parse(req.params.id));
      const action = internal.parse(req.body);
      check(d.status === "Draft" && !d.erase_at, gone, 410);
      if (action.action === "share") {
        const { excerpt, start } = action;
        check(
          await one(
            db,
            "select 1 from members where id=$1 and org=$2 and role<>'viewer' and not suspended for share",
            [u.id, u.org],
          ),
        );
        check(
          action.revision === d.revision &&
            d.draft.body.slice(start, start + excerpt.length) === excerpt,
          changed,
          409,
        );
        check(
          (await rows(db, active + "and r.doc=$1", [d.id])).length < 5,
          "Close an existing discussion before sharing another passage.",
          409,
        );
        const key = random();
        const r = await one(
          db,
          "insert into negotiation_rooms(doc,revision,creator,hashed,start_pos,excerpt) values($1,$2,$3,$4,$5,$6) returning id",
          [d.id, d.revision, u.id, sha(key), start, excerpt],
        );
        await log(
          db,
          d.id,
          u.email,
          "Shared passage",
          JSON.stringify({
            room: r.id,
            revision: d.revision,
            digest: sha(excerpt),
          }),
        );
        return { id: r.id, url: origin + "/#/negotiate/" + key };
      }
      const r = await one<Room>(
        db,
        active + "and r.doc=$1 and r.id=$2 for update of r",
        [d.id, action.room],
      );
      check(r, gone, 410);
      if (action.action === "reply") {
        await post(db, r, u.email, action.turn, {
          sender: "Team",
          comment: action.comment,
        });
        return {};
      }
      await db.query(
        "update negotiation_rooms set closed=clock_timestamp() where id=$1",
        [r.id],
      );
      if (action.action === "close") {
        await log(db, d.id, u.email, "Closed discussion", r.id);
        return {};
      }
      check(action.turn === r.messages.length, stale, 409);
      const proposed = r.messages.findLast(
        (m) => m.sender === "Guest" && m.proposal,
      )?.proposal;
      check(proposed, "No replacement proposed", 409);
      const { body } = d.draft,
        end = r.start_pos + r.excerpt.length;
      check(
        d.revision === action.revision &&
          body.slice(r.start_pos, end) === r.excerpt,
        changed,
        409,
      );
      const next = draftSchema.shape.body.parse(
        body.slice(0, r.start_pos) + passage.parse(proposed) + body.slice(end),
      );
      await db.query(
        "update docs set draft=jsonb_set(draft,'{body}',to_jsonb($2::text)),revision=revision+1,updated=clock_timestamp() where id=$1",
        [d.id, next],
      );
      await version(db, d.id);
      await log(
        db,
        d.id,
        u.email,
        "Accepted wording",
        JSON.stringify({
          room: r.id,
          turn: action.turn,
          revision: d.revision + 1,
          digest: sha(proposed),
        }),
      );
      return { revision: d.revision + 1, body: next };
    }),
  );
  app.post("/api/discussion", async (req, res) => {
    const input = guest.parse(req.body);
    res.json(
      await tx(async (db) => {
        const hashed = sha(input.token);
        // Always take the document lock first, then recheck the live grant.
        const doc = await one(
          db,
          "select id from docs where id=(select doc from negotiation_rooms where hashed=$1) for update",
          [hashed],
        );
        check(doc, gone, 410);
        // Suspension locks the creator before closing rooms. Take locks in that order.
        check(
          await one(
            db,
            "select 1 from members where id=(select creator from negotiation_rooms where hashed=$1) and not suspended and role<>'viewer' for share",
            [hashed],
          ),
          gone,
          410,
        );
        const r = await one<Room>(
          db,
          active + "and r.doc=$1 and r.hashed=$2 for update of r",
          [doc.id, hashed],
        );
        check(r, gone, 410);
        if ("turn" in input)
          await post(db, r, "Guest link", input.turn, {
            sender: "Guest",
            comment: input.comment,
            proposal: input.proposal,
          });
        return { excerpt: r.excerpt, messages: r.messages, expires: r.expires };
      }),
    );
  });
}
