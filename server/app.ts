import { links, workflow } from "./workflow.js";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { authentication, member } from "./auth.js";
import {
  auditSQL,
  check,
  getDoc,
  log,
  memberSQL,
  one,
  origin,
  pool,
  Problem,
  rows,
  sha,
  smtp,
  summarySQL,
  type DB,
} from "./db.js";
import { draftSchema, type User } from "../shared/model.js";
export const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "img-src": ["'self'", "data:", "blob:"],
        "worker-src": ["'self'", "blob:"],
        "script-src": ["'self'", "'wasm-unsafe-eval'"],
        "frame-ancestors": ["'none'"],
        "upgrade-insecure-requests": origin.startsWith("https:") ? [] : null,
      },
    },
    referrerPolicy: { policy: "no-referrer" },
  }),
);
app.get("/health", async (_req, res) => {
  await pool.query("select 1 from spaces limit 1");
  res.json({ ok: true });
});
app.use("/api", (req, res, next) => {
  res.set("cache-control", "no-store");
  if (
    req.method !== "GET" &&
    (!req.is("application/json") ||
      (req.get("origin") !== origin &&
        !(
          req.get("authorization")?.startsWith("Bearer ") && !req.get("origin")
        )))
  )
    return res
      .status(403)
      .json({ error: "Invalid request origin or content type" });
  next();
});
const limit = (max: number) =>
  rateLimit({
    windowMs: 60000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again shortly." },
  });
app.use(
  ["/api/setup", "/api/login", "/api/settings", "/api/recipient"],
  limit(50),
);
app.use("/api", limit(500), express.json({ limit: "22mb" }));
authentication(app);
app.get(
  "/api/workspace",
  member("read", async (db, u, req) => {
    const q = z.string().max(150).default("").parse(req.query.q);
    const service = !!req.get("authorization");
    return {
      user: u,
      smtp,
      documents: await rows(
        db,
        summarySQL +
          `where d.org=$1 and ($2='' or to_tsvector('simple',coalesce(d.draft->>'title','')||' '||coalesce(d.draft->>'body','')) @@ websearch_to_tsquery('simple',$2) or strpos(lower(d.draft->>'title'||''),lower($2))>0 or strpos(lower(d.terms::text),lower($2))>0) order by d.updated desc`,
        [u.org, q],
      ),
      events: await rows(
        db,
        auditSQL + "where d.org=$1 order by e.seq desc limit 150",
        [u.org],
      ),
      members: service
        ? []
        : await rows(db, memberSQL + "where m.org=$1", [u.org]),
      assets: service
        ? []
        : await rows(
            db,
            "select id,kind,name,data from assets where org=$1 order by name",
            [u.org],
          ),
      tasks: await rows(
        db,
        "select t.id,t.title,t.doc,t.done,t.assigned,t.due::text from tasks t join docs d on d.id=t.doc where d.org=$1 order by due",
        [u.org],
      ),
    };
  }),
);
async function version(db: DB, id: string) {
  await db.query(
    "insert into versions(doc,revision,draft) select id,revision,draft from docs where id=$1",
    [id],
  );
}
export async function create(db: DB, u: User, input: unknown, key?: string) {
  const { draft, parent } = z
    .strictObject({ draft: draftSchema, parent: z.uuid().optional() })
    .parse(input);
  if (parent) await getDoc(db, u, parent);
  const digest = sha(JSON.stringify({ draft, parent }));
  if (key) {
    z.string().min(8).max(120).parse(key);
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [u.org + key]);
    const found = await one(
      db,
      "select * from requests where org=$1 and key=$2",
      [u.org, key],
    );
    if (found) {
      check(found.hash === digest, "Idempotency key already used", 409);
      return { id: found.doc };
    }
  }
  const { id } = await one(
    db,
    "insert into docs(org,owner,draft,terms,parent) values($1,$2,$3,$4,$5) returning id",
    [u.org, u.id, draft, draft.terms, parent],
  );
  if (key)
    await db.query("insert into requests values($1,$2,$3,$4)", [
      u.org,
      key,
      digest,
      id,
    ]);
  await version(db, id);
  await log(db, id, u.email, "Created", parent ? "Related to " + parent : "");
  return { id };
}
app.post(
  "/api/documents",
  member("edit", (db, u, req) =>
    create(db, u, req.body, req.get("idempotency-key")),
  ),
);
app.get(
  "/api/documents/:id",
  member("read", async (db, u, req) => {
    const id = z.uuid().parse(req.params.id),
      d = await getDoc(db, u, id);
    const rev = z.coerce.number().int().optional().parse(req.query.revision);
    const draft = rev
      ? (
          await one(
            db,
            "select draft from versions where doc=$1 and revision=$2",
            [id, rev],
          )
        )?.draft
      : d.draft;
    check(draft, "Revision not found", 404);
    return {
      ...(await one(db, summarySQL + "where d.id=$1", [id])),
      draft,
      digest: d.digest,
      fingerprint: d.fingerprint,
      sealed: d.sealed,
      versions: await rows(
        db,
        "select revision,at from versions where doc=$1 order by revision desc",
        [id],
      ),
      events: await rows(db, auditSQL + "where d.id=$1 order by e.seq desc", [
        id,
      ]),
      legacy: !!d.final&&!d.proof,links: req.get("authorization") ? [] : await links(db, d, u),
      deliveries: await rows(
        db,
        "select email,state,kind from jobs where doc=$1 order by created desc limit 30",
        [id],
      ),
    };
  }),
);
app.post(
  "/api/documents/:id/save",
  member("edit", async (db, u, req) => {
    const id = z.uuid().parse(req.params.id),
      d = await getDoc(db, u, id);
    const { revision, draft } = z
      .strictObject({ revision: z.int(), draft: draftSchema })
      .parse(req.body);
    check(
      d.status === "Draft" && d.revision === revision,
      "Document changed. Reopen it before saving.",
      409,
    );
    await db.query(
      "update docs set revision=revision+1,draft=$2,terms=$3,updated=now() where id=$1",
      [id, draft, draft.terms],
    );
    await version(db, id);
    await log(db, id, u.email, "Saved", "Version " + (revision + 1));
    return { revision: revision + 1 };
  }),
);
workflow(app);
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found" });
});
app.use(express.static("dist/web"));
const errors: ErrorRequestHandler = (e, _req, res, _next) => {
  if (e instanceof z.ZodError) {
    const i = e.issues[0];
    return res.status(400).json({ error: i.path.join(".") + " " + i.message });
  }
  if (e instanceof Problem)
    return res.status(e.status).json({ error: e.message });
  if (e instanceof RangeError)
    return res.status(400).json({ error: e.message });
  if (e.code === "23505")
    return res.status(409).json({ error: "This entry already exists" });
  if (e.status === 413 || e.status === 400)
    return res.status(e.status).json({ error: "Invalid or oversized request" });
  console.error("Request failed", e.code || e.name);
  res
    .status(500)
    .json({ error: "The operation failed. No changes were saved." });
};
app.use(errors);
