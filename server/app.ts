import { payments, stripeEvents } from "./payments.js";
import { imports } from "./imports.js";
import { intelligence } from "./intelligence.js";
import { lifecycle } from "./lifecycle.js";
import { verificationMaterial } from "./evidence.js";
import { enabledPolicies } from "./assurance.js";
import { resolve } from "node:path";
import { oidc } from "./oidc.js";
import { catalogue } from "./catalogue.js";
import { create, version } from "./drafts.js";
import { distribution, formLink } from "./distribution.js";
import { mailboxes, mailAvailable } from "./mailboxes.js";
import { links, workflow } from "./workflow.js";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { limit } from "./throttle.js";
import { z } from "zod";
import { authentication, member } from "./auth.js";
import { verifiedStatus } from "./verified-status.js";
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
  summarySQL,
} from "./db.js";
import { draftSchema } from "../shared/model.js";
export const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "object-src": ["'none'"],
        "base-uri": ["'none'"],
        "form-action": ["'self'"],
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
const embed = process.env.EMBED_ORIGIN;
if (embed) {
  const allowed = new URL(embed);
  if (allowed.origin !== embed || allowed.protocol !== "https:")
    throw Error("EMBED_ORIGIN requires one HTTPS origin");
  app.get("/embed", (_req, res) => {
    res.removeHeader("X-Frame-Options");
    const csp = String(res.getHeader("content-security-policy"));
    res.set(
      "content-security-policy",
      csp.replace(/frame-ancestors [^;]+/, "frame-ancestors " + embed),
    );
    res.sendFile("index.html", { root: resolve("dist/web") });
  });
}
app.get("/api/public-key", (_req, res) =>
  res.set("cache-control", "no-store").json(verificationMaterial()),
);
app.get("/health", async (_req, res) => {
  await pool.query("select 1 from spaces limit 1");
  res.json({ ok: true });
});
stripeEvents(app);
app.use("/api", (req, res, next) => {
  res.set("cache-control", "no-store");
  if (
    req.method !== "GET" &&
    (!req.is("application/json") ||
      (req.get("origin") !== origin &&
        !(
          (req.path === "/documents" || req.path === "/v1/documents") &&
          /^Bearer [\w-]+$/.test(req.get("authorization") || "") &&
          !req.get("origin") &&
          !req.get("cookie")
        )))
  )
    return res
      .status(403)
      .json({ error: "Invalid request origin or content type" });
  next();
});
app.use(
  [
    "/api/setup",
    "/api/login",
    "/api/recover",
    "/api/settings",
    "/api/recipient",
  ],
  limit("auth", 50),
);
app.use("/api", limit("api", 500));
app.use(
  [
    "/api/setup",
    "/api/login",
    "/api/recover",
    "/api/settings",
    "/api/public",
    "/api/discussion",
    "/api/oidc",
    "/api/mailboxes",
  ],
  express.json({ limit: "32kb", inflate: false }),
);
app.use(
  "/api",
  express.json({ limit: "22mb", inflate: false }),
  (req, res, next) => {
    if (
      req.method !== "GET" &&
      (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    )
      return res.status(400).json({ error: "Send a JSON object." });
    next();
  },
);
authentication(app);
payments(app);
mailboxes(app);
oidc(app);
app.get("/api/v1/documents", catalogue);
app.get(
  "/api/workspace",
  member("read", async (db, u, req) => {
    const q = z.string().max(150).default("").parse(req.query.q);
    const service = !!req.get("authorization");
    return {
      user: u,
      smtp: await mailAvailable(db, u.org),
      signingPolicies: enabledPolicies(),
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
      memberEvents:
        service || u.role !== "owner"
          ? []
          : await rows(
              db,
              "select e.seq,e.access,e.at,a.name as actor,m.email as subject from member_events e join members a on a.id=e.actor join members m on m.id=e.subject where e.org=$1 order by e.seq desc limit 50",
              [u.org],
            ),
      members: service
        ? []
        : await rows(
            db,
            memberSQL + "where m.org=$1 and (not m.suspended or $2)",
            [u.org, u.role === "owner"],
          ),
      assets: service
        ? []
        : await rows(
            db,
            "select id,kind,name,data from assets where org=$1 order by name",
            [u.org],
          ),
      tasks: await rows(
        db,
        "select t.id,t.title,t.doc,t.done,t.assigned,t.due::text,t.repeat_days as interval,t.escalate from tasks t join docs d on d.id=t.doc where d.org=$1 order by due",
        [u.org],
      ),
    };
  }),
);
function idempotencyKey(optional: boolean, key?: string) {
  const format = z
    .string()
    .min(8)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/);
  return optional ? format.optional().parse(key) : format.parse(key);
}
app.get("/api/v1/documents/:id/status", member("read", verifiedStatus));
app.post(
  ["/api/documents", "/api/v1/documents"],
  member("edit", (db, u, req) =>
    create(
      db,
      u,
      req.body,
      idempotencyKey(req.path === "/api/documents", req.get("idempotency-key")),
    ),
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
        "select revision,at,label from versions where doc=$1 order by revision desc",
        [id],
      ),
      events: await rows(db, auditSQL + "where d.id=$1 order by e.seq desc", [
        id,
      ]),
      formUrl:
        !req.get("authorization") && u.role !== "viewer"
          ? await formLink(db, id)
          : undefined,
      delegation:
        u.role !== "viewer" && !req.get("authorization")
          ? await one(
              db,
              "select id,name,email from delegation where doc=$1 and accepted is null",
              [id],
            )
          : undefined,
      attachments:
        d.final && d.proof
          ? await rows(
              db,
              `select k::int as index,coalesce(nullif($2::jsonb->(k::int)->>'label',''),'Attachment '||(k::int+1)) as label from decisions cross join lateral jsonb_object_keys(answers) k where doc=$1 and $2::jsonb->(k::int)->>'type'='attachment'`,
              [id, JSON.stringify(d.draft.fields)],
            )
          : [],
      legacy: !!d.final && !d.proof,
      links: req.get("authorization") ? [] : await links(db, d, u),
      deliveries: await rows(
        db,
        "select email,state,kind from jobs where doc=$1 order by created desc limit 30",
        [id],
      ),
    };
  }),
);
app.post(
  "/api/documents/:id/name-version",
  member("edit", async (db, u, req) => {
    const id = z.uuid().parse(req.params.id),
      d = await getDoc(db, u, id);
    const { revision, label } = z
      .strictObject({
        revision: z.int().positive(),
        label: z.string().trim().min(1).max(80),
      })
      .parse(req.body);
    check(
      d.status === "Draft" && !d.erase_at,
      "Only a live draft can be named",
      409,
    );
    const version = await one(
      db,
      "update versions set label=$3 where doc=$1 and revision=$2 and label is null returning revision,label",
      [id, revision, label],
    );
    check(version, "Version unavailable or already named", 409);
    await log(db, id, u.email, "Named version", revision + " · " + label);
    return version;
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
app.use("/api/public", limit("public", 10));
imports(app);
distribution(app);
intelligence(app);
lifecycle(app);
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
  if (e.status === 413 || e.status === 400 || e.status === 415)
    return res.status(e.status).json({ error: "Invalid or oversized request" });
  console.error("Request failed", e.code || e.name);
  res
    .status(500)
    .json({ error: "The operation failed. No changes were saved." });
};
app.use(errors);
