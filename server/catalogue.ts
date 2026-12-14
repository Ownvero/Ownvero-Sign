import { z } from "zod";
import { member } from "./auth.js";
import { check, equal, mac, rows } from "./db.js";

const filters = z.strictObject({
  q: z.string().trim().max(150).default(""),
  status: z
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
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z
    .string()
    .regex(/^[\w-]{1,160}\.[\w-]{43}$/)
    .optional(),
});

// Avoid returning the workspace, blobs or a full result count. A cursor
// authenticates only a page position. Membership is checked for every page.
export const catalogue = member("read", async (db, u, req) => {
  const { q, status, limit, cursor } = filters.parse(req.query);
  const tag = (position: string) =>
    mac(JSON.stringify(["catalogue/v1", u.org, q, status, position]));
  let before: string | undefined, tie: string | undefined;
  if (cursor) {
    const [position, token] = cursor.split(".");
    check(
      equal(tag(position), token),
      "This page does not match the selected filters",
      400,
    );
    [before, tie] = JSON.parse(
      Buffer.from(position, "base64url").toString("utf8"),
    );
  }
  // A date-ordered LIMIT can make PostgreSQL walk an entire workspace
  // looking for rare text. Give the GIN index an unordered, bounded search
  // first. If that fills, order the complete match set before paging.
  const matching = `select d.id,d.updated from docs d
    where d.org=$1 and ($2::text is null or d.status=$2)
      and ($3='' or to_tsvector('simple',coalesce(d.draft->>'title','')||' '||coalesce(d.draft->>'body','')) @@ plainto_tsquery('simple',$3))
      and ($4::timestamptz is null or (d.updated,d.id) < ($4,$5::uuid))`;
  const order = "order by d.updated desc,d.id desc limit $6";
  const page = q
    ? `with candidates as materialized (${matching} limit 256)
       select id,updated from candidates where (select count(*) from candidates)<256
       union all
       (${matching} and (select count(*) from candidates)=256 ${order})`
    : `${matching} ${order}`;
  // Preserve the full PostgreSQL timestamp. Date objects would drop
  // microseconds and skip records between page boundaries.
  const documents = await rows(
    db,
    `
    select d.id, d.status, d.revision, d.draft->>'title' as title, d.terms,
           to_char(d.updated at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated,
           (select m.name from members m where m.id=d.owner and m.org=d.org) as owner
    from (${page}) p join docs d on d.id=p.id and d.org=$1
    order by p.updated desc,p.id desc limit $6`,
    [u.org, status, q, before, tie, limit + 1],
  );
  let nextCursor: string | null = null;
  if (documents.length > limit) {
    documents.pop();
    const last = documents[documents.length - 1];
    const position = Buffer.from(
      JSON.stringify([last.updated, last.id]),
    ).toString("base64url");
    nextCursor = position + "." + tag(position);
  }
  return { documents, nextCursor };
});
