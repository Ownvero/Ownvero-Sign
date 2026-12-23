import {
  account,
  canSetup,
  endAccess,
  newCodes,
  passwordCheck,
  recover,
} from "./account.js";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import {
  check,
  decrypt,
  encrypt,
  equal,
  memberSQL,
  one,
  origin,
  Problem,
  password,
  random,
  sha,
  tx,
  type DB,
} from "./db.js";
import type { User } from "../shared/model.js";
export const session = (req: Request) =>
  sha(req.headers.cookie?.match(/(?:^|; )ownvero_sign=([\w-]+)/)?.[1] || "");
const authSchema = z.object({
  email: z.email().max(200).toLowerCase(),
  password: z.string().min(12).max(256),
  code: z.string().trim().max(40).optional(),
});
const label = z.string().trim().min(1).max(90);
const setupSchema = authSchema.extend({
  name: label,
  key: z.string().max(200),
  workspace: z.string().max(100).optional(),
});
function factor(email: string, secret: string) {
  return new TOTP({
    issuer: "Ownvero Sign",
    label: email,
    secret: Secret.fromBase32(decrypt(secret)),
  });
}
async function verify(
  db: DB,
  id: string,
  email: string,
  secret: string,
  code: string,
) {
  const now = Date.now(),
    delta = factor(email, secret).validate({
      token: code,
      window: 1,
      timestamp: now,
    });
  check(delta !== null, "Enter a current authenticator code", 401);
  check(
    (
      await db.query(
        "update members set last_step=$1 where id=$2 and (last_step is null or last_step<$1)",
        [Math.floor(now / 30000) + delta, id],
      )
    ).rowCount,
    "Use the next code",
    401,
  );
}
export function authentication(app: Express) {
  app.get("/api/bootstrap", async (_req, res) => {
    res.json({ setup: await tx(canSetup) });
  });
  app.get(
    "/api/security",
    member("read", (db, u, req) => account(db, u, session(req))),
  );
  app.post(["/api/setup", "/api/login"], async (req, res) => {
    const raw = random();
    await tx(async (db) => {
      let id: string;
      if (req.path === "/api/setup") {
        const input = setupSchema.parse(req.body);
        const invite = await one(
          db,
          "delete from invites where hashed=$1 and email=$2 and expires>now() returning *",
          [sha(input.key), input.email],
        );
        const setup = process.env.SETUP_KEY;
        check(
          invite || (setup && setup.length >= 16 && equal(input.key, setup)),
          "Invalid setup key or invitation",
        );
        if (!invite) {
          // Serialise first-owner claims with the workspace insert, including across processes.
          await db.query("select pg_advisory_xact_lock(774321)");
          check(
            await canSetup(db),
            "Setup has closed. Sign in or ask for an invitation.",
          );
        }
        const org =
          invite?.org ??
          (
            await one(db, "insert into spaces(name) values($1) returning id", [
              label.parse(input.workspace),
            ])
          ).id;
        id = (
          await one(
            db,
            "insert into members(org,email,name,password,role) values($1,$2,$3,$4,$5) returning id",
            [
              org,
              input.email,
              input.name,
              await password(input.password),
              invite?.role ?? "owner",
            ],
          )
        ).id;
      } else {
        const input = authSchema.parse(req.body);
        const user = await one(
          db,
          "select * from members where email=$1 and not suspended for update",
          [input.email],
        );
        const candidate = await password(
          input.password,
          user?.password.split(".")[0],
        );
        check(
          user && equal(user.password, candidate),
          "Check email and password",
          401,
        );
        if (user.mfa) {
          if (input.code && input.code.length > 12)
            await recover(db, user.id, input.code);
          else
            await verify(db, user.id, user.email, user.mfa, input.code || "");
        }
        id = user.id;
      }
      await db.query("insert into sessions(hashed,member) values($1,$2)", [
        sha(raw),
        id,
      ]);
    });
    res
      .cookie("ownvero_sign", raw, {
        httpOnly: true,
        sameSite: "strict",
        secure: origin.startsWith("https:"),
        maxAge: 43200000,
      })
      .json({ ok: true });
  });
  app.post("/api/recover", async (req, res) => {
    const input = authSchema
      .extend({
        code: z.string().regex(/^\d{6}$/),
        recovery: z.string().min(20).max(40),
      })
      .strict()
      .parse(req.body);
    await tx(async (db) => {
      const user = await one(
        db,
        "select id,mfa from members where email=$1 and not suspended for update",
        [input.email],
      );
      const denied =
        "Check your recovery details and use a new authenticator code.";
      check(user?.mfa, denied, 401);
      try {
        // Verify the high-entropy code first. A short TOTP alone is never a reset credential.
        await recover(db, user.id, input.recovery);
        await verify(db, user.id, input.email, user.mfa, input.code);
      } catch (error) {
        if (error instanceof Problem && error.status === 401)
          throw new Problem(401, denied);
        throw error;
      }
      await db.query(
        "update members set password=$1,pending=null,factor_expires=null where id=$2",
        [await password(input.password), user.id],
      );
      await db.query("delete from api_keys where member=$1", [user.id]);
    });
    res.json({ ok: true });
  });
  app.post("/api/logout", async (req, res) => {
    await tx((db) =>
      db.query("delete from sessions where hashed=$1", [session(req)]),
    );
    res.clearCookie("ownvero_sign").json({ ok: true });
  });
  app.post(
    "/api/settings/:action",
    member("read", async (db, u, req) => {
      const { action } = req.params;
      if (["end-session", "withdraw", "drop-key"].includes(String(action))) {
        check(action === "end-session" || u.role === "owner");
        return endAccess(db, u, session(req), String(action), req.body);
      }
      if (action === "revoke") {
        await db.query("delete from sessions where member=$1 and hashed<>$2", [
          u.id,
          session(req),
        ]);
        return {};
      }
      if (action === "factor") {
        check(!u.mfa);
        await passwordCheck(db, u.id, req.body.password);
        const secret = new Secret({ size: 20 }).base32,
          enc = encrypt(secret);
        await db.query(
          "update members set pending=$1,factor_expires=now()+interval '10 minutes' where id=$2 and mfa is null",
          [enc, u.id],
        );
        return {
          secret,
          qr: await QRCode.toDataURL(factor(u.email, enc).toString()),
        };
      }
      if (action === "confirm") {
        const entry = await one(
          db,
          "select pending from members where id=$1 and factor_expires>now() for update",
          [u.id],
        );
        const pending = entry?.pending;
        check(pending && !u.mfa, "Start authenticator setup again.", 409);
        await verify(
          db,
          u.id,
          u.email,
          pending,
          z.string().parse(req.body.code),
        );
        await db.query(
          "update members set mfa=pending,pending=null,factor_expires=null where id=$1",
          [u.id],
        );
        await db.query("delete from sessions where member=$1 and hashed<>$2", [
          u.id,
          session(req),
        ]);
        return { recovery: await newCodes(db, u.id) };
      }
      if (action === "replace-codes") {
        await passwordCheck(db, u.id, req.body.password);
        const item = await one(db, "select mfa from members where id=$1", [
          u.id,
        ]);
        check(item.mfa);
        await verify(
          db,
          u.id,
          u.email,
          item.mfa,
          z.string().length(6).parse(req.body.code),
        );
        return { recovery: await newCodes(db, u.id) };
      }
      check(u.role === "owner");
      if (action === "transfer") {
        const input = z
          .strictObject({
            member: z.uuid(),
            code: z.string().regex(/^\d{6}$/),
            password: z.string().max(256),
          })
          .parse(req.body);
        await passwordCheck(db, u.id, input.password);
        const current = await one(
          db,
          "select mfa from members where id=$1 and role='owner' and not suspended",
          [u.id],
        );
        check(
          current?.mfa,
          "Enable two-step sign-in before transferring ownership.",
        );
        await verify(db, u.id, u.email, current.mfa, input.code);
        const next = await one(
          db,
          "select id from members where org=$1 and id=$2 and role='editor' and mfa is not null and not suspended for update",
          [u.org, input.member],
        );
        check(next, "Choose an active editor with two-step sign-in.", 404);
        const ids = [u.id, next.id];
        await db.query(
          "update members set role=case when id=$1 then 'owner' else 'editor' end where id=any($2::uuid[])",
          [next.id, ids],
        );
        for (const table of [
          "api_keys",
          "oidc_factors",
          "oidc_states",
          "sessions",
        ])
          await db.query(
            "delete from " + table + " where member=any($1::uuid[])",
            [ids],
          );
        await db.query("delete from invites where org=$1", [u.org]);
        await db.query(
          "insert into member_events(org,actor,subject,access) values($1,$2,$2,'editor'),($1,$2,$3,'owner')",
          [u.org, u.id, next.id],
        );
        return {};
      }
      if (action === "member") {
        const { member: subject, access } = z
          .strictObject({
            member: z.uuid(),
            access: z.enum(["editor", "viewer", "suspended"]),
          })
          .parse(req.body);
        const changed = await db.query(
          "update members set suspended=($3='suspended'),role=case when $3='suspended' then role else $3 end where id=$1 and org=$2 and role<>'owner'",
          [subject, u.org, access],
        );
        check(changed.rowCount, "Member unavailable", 404);
        await db.query("delete from sessions where member=$1", [subject]);
        await db.query("delete from oidc_factors where member=$1", [subject]);
        await db.query("delete from oidc_states where member=$1", [subject]);
        await db.query("delete from api_keys where member=$1", [subject]);
        if (access !== "editor") {
          await db.query(
            "delete from forms f using docs d where f.doc=d.id and d.owner=$1",
            [subject],
          );
          await db.query(
            "update negotiation_rooms set closed=clock_timestamp() where creator=$1 and closed is null",
            [subject],
          );
        }
        await db.query(
          "insert into member_events(org,actor,subject,access) values($1,$2,$3,$4)",
          [u.org, u.id, subject, access],
        );
        return {};
      }
      if (action === "invite") {
        const { email, role } = z
          .object({
            email: z.email().toLowerCase(),
            role: z.enum(["editor", "viewer"]),
          })
          .parse(req.body);
        const key = random();
        await db.query("select pg_advisory_xact_lock(hashtext($1))", [
          u.org + email,
        ]);
        await db.query("delete from invites where org=$1 and email=$2", [
          u.org,
          email,
        ]);
        await db.query(
          "insert into invites(hashed,org,email,role) values($1,$2,$3,$4)",
          [sha(key), u.org, email, role],
        );
        return { key };
      }
      if (action === "key") {
        const key = random();
        await db.query(
          "insert into api_keys(hashed,member,scope) values($1,$2,$3)",
          [
            sha(key),
            u.id,
            z.enum(["status", "read", "draft"]).parse(req.body.scope),
          ],
        );
        return { key };
      }
      if (action === "revoke-keys") {
        await db.query("delete from api_keys where member=$1", [u.id]);
        return {};
      }
      check(false, "Unknown setting", 404);
    }),
  );
}
export type FileResult = { bytes: Buffer; filename: string; mime: string };
export function respond(res: Response, data: unknown) {
  if (
    data &&
    typeof data === "object" &&
    "bytes" in data &&
    "filename" in data
  ) {
    const f = data as FileResult;
    return res.attachment(f.filename).type(f.mime).send(f.bytes);
  }
  return res.json(data);
}
function serviceScope(method: string, path: string) {
  if (
    method === "POST" &&
    (path === "/api/documents" || path === "/api/v1/documents")
  )
    return "draft";
  if (method !== "GET") return "";
  if (/^\/api\/v1\/documents\/[\w-]+\/status$/.test(path)) return "status";
  if (
    path === "/api/v1/documents" ||
    /^\/api\/(workspace|documents\/[\w-]+(\/file\/(final|certificate|proof))?)$/.test(
      path,
    )
  )
    return "read";
  return "";
}

export function member(
  level: "read" | "edit" | "owner",
  fn: (db: DB, u: User, req: Request) => Promise<unknown>,
) {
  return async (req: Request, res: Response) => {
    const data = await tx(async (db) => {
      const bearer = req.get("authorization")?.match(/^Bearer ([\w-]+)$/)?.[1];
      if (req.get("authorization") !== undefined)
        check(bearer, "Invalid service key", 401);
      let u: User;
      if (bearer) {
        const scope = serviceScope(req.method, req.path);
        check(scope);
        const service = await one(
          db,
          "select member,scope from api_keys where hashed=$1",
          [sha(bearer)],
        );
        check(service, "Invalid service key", 401);
        if (req.get("ownvero-sign-require-status-scope") === "1")
          check(service.scope === "status");
        check(
          service.scope === "draft" ||
            (service.scope === "read" && scope !== "draft") ||
            (service.scope === "status" && scope === "status"),
        );
        u = await one<User>(db, memberSQL + "where m.id=$1", [service.member]);
      } else {
        const row = await one(
          db,
          "update sessions set seen=now() where hashed=$1 and expires>now() and seen>now()-interval '1 hour' returning member",
          [session(req)],
        );
        check(row, "Sign in to continue", 401);
        u = await one<User>(db, memberSQL + "where m.id=$1", [row.member]);
      }
      check(u && !u.suspended, "Sign in to continue", 401);
      check(
        level === "read" ||
          u.role === "owner" ||
          (level === "edit" && u.role === "editor"),
      );
      return fn(db, u, req);
    });
    respond(res, data);
  };
}
export { verify as verifyMfa };
