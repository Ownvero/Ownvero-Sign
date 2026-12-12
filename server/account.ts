import { randomBytes } from "node:crypto";
import { z } from "zod";
import { check, equal, mac, one, password, rows, type DB } from "./db.js";
import type { User } from "../shared/model.js";
export async function canSetup(db: DB) {
  return (
    (process.env.SETUP_KEY?.length ?? 0) >= 16 &&
    (process.env.ALLOW_MULTIPLE_WORKSPACES === "true" ||
      !(await one(db, "select 1 from spaces limit 1")))
  );
}
export async function account(db: DB, u: User, current: string) {
  const owner = u.role === "owner";
  return {
    member: u.id,
    sessions: await rows(
      db,
      "select public_id as id,hashed=$2 as current,seen,expires from sessions where member=$1 and expires>now() and seen>now()-interval '1 hour' order by seen desc",
      [u.id, current],
    ),
    keys: owner
      ? await rows(
          db,
          "select public_id as id,scope,created from api_keys where member=$1 order by created desc",
          [u.id],
        )
      : [],
    invites: owner
      ? await rows(
          db,
          "select public_id as id,email,role,expires from invites where org=$1 and expires>now() order by expires desc",
          [u.org],
        )
      : [],
    remaining: Number(
      (
        await one(db, "select count(*) from recovery_codes where member=$1", [
          u.id,
        ])
      ).count,
    ),
    provision: owner && (await canSetup(db)),
    local: ["localhost", "127.0.0.1"].includes(
      new URL(process.env.APP_URL || "http://127.0.0.1:4317").hostname,
    ),
  };
}
export async function endAccess(
  db: DB,
  u: User,
  current: string,
  action: string,
  input: unknown,
) {
  const { id } = z.strictObject({ id: z.uuid() }).parse(input);
  const result =
    action === "end-session"
      ? await db.query(
          "delete from sessions where public_id=$1 and member=$2 and hashed<>$3",
          [id, u.id, current],
        )
      : action === "withdraw"
        ? await db.query("delete from invites where public_id=$1 and org=$2", [
            id,
            u.org,
          ])
        : await db.query(
            "delete from api_keys where public_id=$1 and member=$2",
            [id, u.id],
          );
  check(result.rowCount, "No active record found.", 404);
  return {};
}
export async function passwordCheck(db: DB, id: string, input: unknown) {
  const pass = z.string().max(256).parse(input);
  const user = await one(
    db,
    "select password from members where id=$1 and not suspended for update",
    [id],
  );
  check(
    user &&
      equal(await password(pass, user.password.split(".")[0]), user.password),
    "Enter your current password.",
    401,
  );
}
const hashCode = (id: string, value: string) =>
  mac("recovery:" + id + ":" + value.toLowerCase().replaceAll("-", "").trim());
export async function newCodes(db: DB, id: string) {
  const codes = Array.from(
    { length: 8 },
    () => randomBytes(12).toString("hex").match(/.{6}/g)?.join("-") ?? "",
  );
  await db.query("delete from recovery_codes where member=$1", [id]);
  await db.query(
    "insert into recovery_codes(member,hashed) select $1,unnest($2::text[])",
    [id, codes.map((c) => hashCode(id, c))],
  );
  return codes;
}
export async function recover(db: DB, id: string, code: string) {
  const result = await db.query(
    "delete from recovery_codes where member=$1 and hashed=$2",
    [id, hashCode(id, code)],
  );
  check(
    result.rowCount,
    "Enter a current authenticator code or an unused recovery code.",
    401,
  );
  await db.query("delete from sessions where member=$1", [id]);
  await db.query("delete from oidc_factors where member=$1", [id]);
  await db.query("delete from oidc_states where member=$1", [id]);
}
