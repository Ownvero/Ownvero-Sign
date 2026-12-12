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
  password,
  random,
  sha,
  tx,
  type DB,
} from "./db.js";
import type { User } from "../shared/model.js";
export const session = (req: Request) =>
  sha(req.headers.cookie?.match(/(?:^|; )pactora=([\w-]+)/)?.[1] || "");
const authSchema = z.object({
  email: z.email().max(200).toLowerCase(),
  password: z.string().min(12).max(256),
  code: z.string().max(12).optional(),
});
const label = z.string().trim().min(1).max(90);
const setupSchema = authSchema.extend({
  name: label,
  key: z.string().max(200),
  workspace: z.string().max(100).optional(),
});
function factor(email: string, secret: string) {
  return new TOTP({
    issuer: "PACTORA",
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
        const user = await one(db, "select * from members where email=$1", [
          input.email,
        ]);
        const candidate = await password(
          input.password,
          user?.password.split(".")[0],
        );
        check(
          user && equal(user.password, candidate),
          "Check email and password",
          401,
        );
        if (user.mfa)
          await verify(db, user.id, user.email, user.mfa, input.code || "");
        id = user.id;
      }
      await db.query("insert into sessions(hashed,member) values($1,$2)", [
        sha(raw),
        id,
      ]);
    });
    res
      .cookie("pactora", raw, {
        httpOnly: true,
        sameSite: "strict",
        secure: origin.startsWith("https:"),
        maxAge: 43200000,
      })
      .json({ ok: true });
  });
  app.post("/api/logout", async (req, res) => {
    await tx((db) =>
      db.query("delete from sessions where hashed=$1", [session(req)]),
    );
    res.clearCookie("pactora").json({ ok: true });
  });
  app.post(
    "/api/settings/:action",
    member("read", async (db, u, req) => {
      const { action } = req.params;
      if (action === "revoke") {
        await db.query("delete from sessions where member=$1 and hashed<>$2", [
          u.id,
          session(req),
        ]);
        return {};
      }
      if (action === "factor") {
        check(!u.mfa);
        const secret = new Secret({ size: 20 }).base32,
          enc = encrypt(secret);
        await db.query(
          "update members set pending=$1 where id=$2 and mfa is null",
          [enc, u.id],
        );
        return {
          secret,
          qr: await QRCode.toDataURL(factor(u.email, enc).toString()),
        };
      }
      if (action === "confirm") {
        const { pending } = await one(
          db,
          "select pending from members where id=$1 for update",
          [u.id],
        );
        check(pending && !u.mfa);
        await verify(
          db,
          u.id,
          u.email,
          pending,
          z.string().parse(req.body.code),
        );
        await db.query(
          "update members set mfa=pending,pending=null where id=$1",
          [u.id],
        );
        await db.query("delete from sessions where member=$1 and hashed<>$2", [
          u.id,
          session(req),
        ]);
        return {};
      }
      check(u.role === "owner");
      if (action === "invite") {
        const { email, role } = z
          .object({
            email: z.email().toLowerCase(),
            role: z.enum(["editor", "viewer"]),
          })
          .parse(req.body);
        const key = random();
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
          [sha(key), u.id, z.enum(["read", "draft"]).parse(req.body.scope)],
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
export function member(
  level: "read" | "edit" | "owner",
  fn: (db: DB, u: User, req: Request) => Promise<unknown>,
) {
  return async (req: Request, res: Response) => {
    const data = await tx(async (db) => {
      const bearer = req.get("authorization")?.match(/^Bearer ([\w-]+)$/)?.[1];
      let u: User;
      if (bearer) {
        const scope =
          req.path === "/api/documents" && req.method === "POST"
            ? "draft"
            : req.method === "GET" &&
                /^\/api\/(workspace|documents\/[\w-]+(\/file\/(final|certificate|proof))?)$/.test(
                  req.path,
                )
              ? "read"
              : "";
        check(scope);
        const service = await one(
          db,
          "select member,scope from api_keys where hashed=$1",
          [sha(bearer)],
        );
        check(service, "Invalid service key", 401);
        check(scope === "read" || service.scope === "draft");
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
      check(u, "Sign in to continue", 401);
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
