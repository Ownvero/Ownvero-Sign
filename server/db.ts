import { applicationKeys, fingerprint } from "./keys.js";
import pg from "pg";
import { readFile } from "node:fs/promises";
import {
  createHash,
  randomBytes,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
  createHmac,
  scrypt,
} from "node:crypto";
import type { Draft, Status, Terms, User } from "../shared/model.js";
import { stage } from "../shared/model.js";
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 15,
  statement_timeout: 30000,
  idle_in_transaction_session_timeout: 60000,
});
export type DB = pg.PoolClient;
export const origin = process.env.APP_URL || "http://127.0.0.1:4317";
export const smtp = Boolean(process.env.SMTP_URL && process.env.MAIL_FROM);
const key = () => Buffer.from(process.env.SECRET || "", "hex");
export async function init() {
  if (
    !process.env.DATABASE_URL ||
    !/^([0-9a-fA-F]{64})$/.test(process.env.SECRET || "") ||
    new URL(origin).origin !== origin ||
    (!origin.startsWith("https:") &&
      !["localhost", "127.0.0.1"].includes(new URL(origin).hostname))
  )
    throw new Error(
      "Set DATABASE_URL, SECRET (32 hex-encoded bytes) and APP_URL (origin, HTTPS outside loopback)",
    );
  if (
    !applicationKeys().evidence &&
    !["localhost", "127.0.0.1"].includes(new URL(origin).hostname)
  )
    throw Error(
      "Set independent ENCRYPTION_KEYS and EVIDENCE_SEED before starting outside loopback",
    );
  const schema = await Promise.all(
    ["schema", "mailboxes", "oidc"].map((name) =>
      readFile("server/" + name + ".sql", "utf8"),
    ),
  );
  const digest = sha(JSON.stringify(schema));
  await tx(async (db) => {
    await db.query("select pg_advisory_xact_lock(774320)");
    // Even ALTER ... IF NOT EXISTS takes an exclusive lock. Avoid running it
    // against active requests when another instance has applied this build.
    await db.query(
      "create table if not exists ownvero_sign_schema(singleton boolean primary key check(singleton), fingerprint text not null)",
    );
    if (
      await one(
        db,
        "select 1 from ownvero_sign_schema where singleton and fingerprint=$1",
        [digest],
      )
    )
      return;
    for (const statement of schema) await db.query(statement);
    await db.query(
      "insert into ownvero_sign_schema values(true,$1) on conflict(singleton) do update set fingerprint=excluded.fingerprint",
      [digest],
    );
  });
}
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function check(
  value: unknown,
  message = "Access denied",
  status = 403,
): asserts value {
  if (!value) throw new Problem(status, message);
}
export const random = () => randomBytes(32).toString("base64url");
export const sha = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
export const mac = (s: string) =>
  createHmac("sha256", key()).update(s).digest("base64url");
export const equal = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
function header(key: Buffer) {
  return "gcm2." + fingerprint(key) + ".";
}
export function encrypt(text: string) {
  const { encryption, authority } = applicationKeys();
  const prefix = encryption.length ? header(encryption[0]) : "";
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", encryption[0] ?? authority, iv);
  c.setAAD(Buffer.from(prefix));
  return (
    prefix +
    Buffer.concat([iv, c.update(text), c.final(), c.getAuthTag()]).toString(
      "base64",
    )
  );
}
export function decrypt(data: string) {
  const { encryption, authority } = applicationKeys();
  const prefix = data.slice(0, data.lastIndexOf(".") + 1);
  const readKey = prefix
    ? encryption.find((k) => header(k) === prefix)
    : authority;
  if (!readKey) throw Error("Unknown encryption key");
  const encoded = data.slice(prefix.length);
  const b = Buffer.from(encoded, "base64");
  if (b.length < 28 || b.toString("base64") !== encoded)
    throw Error("Invalid ciphertext");
  const c = createDecipheriv("aes-256-gcm", readKey, b.subarray(0, 12));
  c.setAAD(Buffer.from(prefix));
  c.setAuthTag(b.subarray(-16));
  return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString();
}
export async function password(value: string, salt = random()) {
  return (
    salt +
    "." +
    (await new Promise<string>((resolve, reject) =>
      scrypt(
        value,
        salt,
        64,
        { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
        (e, v) => (e ? reject(e) : resolve(v.toString("hex"))),
      ),
    ))
  );
}
export async function tx<T>(fn: (db: DB) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const result = await fn(db);
    await db.query("commit");
    return result;
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
export async function rows<T = Record<string, string>>(
  db: DB,
  sql: string,
  args: unknown[] = [],
) {
  return (await db.query(sql, args)).rows as T[];
}
export async function one<T = Record<string, string>>(
  db: DB,
  sql: string,
  args: unknown[] = [],
) {
  return (await rows<T>(db, sql, args))[0];
}
export interface Doc {
  parent: string | null;
  id: string;
  org: string;
  draft: Draft;
  status: Status;
  revision: number;
  terms: Terms;
  digest: string;
  commitment: string;
  source: Buffer;
  expires: Date;
  fingerprint: string;
  owner: string;
  hold: boolean;
  erase_at: Date | null;
  sealed: boolean;
  proof: { payload: string; signature: string; publicKey: string };
  final: Buffer;
  certificate: Buffer;
}
export type Decision = {
  idx: number;
  nonce: string | null;
  at: Date | null;
  mark: string;
  answers: Record<string, string>;
  attempts: number;
  otp: string;
  code: string;
  valid: Date;
  requested: Date;
};
export async function getDoc(db: DB, u: User, id: string) {
  const doc = await one<Doc>(
    db,
    "select * from docs where org=$1 and id=$2 for update",
    [u.org, id],
  );
  check(doc, "Document not found", 404);
  return doc;
}
export const decisions = (db: DB, id: string) =>
  rows<Decision>(db, "select * from decisions where doc=$1 order by idx", [id]);
export const pending = (d: Doc, all: Decision[]) =>
  stage(
    d.draft.parties,
    all.filter((r) => r.at).map((r) => r.idx),
  );
export async function log(
  db: DB,
  id: string,
  actor: string,
  event: string,
  detail = "",
) {
  const at = new Date().toISOString(),
    prev =
      (
        await one(
          db,
          "select hash from events where doc=$1 order by seq desc limit 1",
          [id],
        )
      )?.hash || "";
  const hash = sha(JSON.stringify([prev, id, at, actor, event, detail]));
  await db.query(
    "insert into events(doc,actor,event,detail,at,prev,hash) values($1,$2,$3,$4,$5,$6,$7)",
    [id, actor, event, detail, at, prev, hash],
  );
  return hash;
}
export const auditSQL =
  "select e.doc as id,d.draft->>'title' as title,e.actor,e.at,e.event,e.detail,e.hash,e.prev from events e join docs d on d.id=e.doc ";
export const summarySQL = `select d.id,d.archived,d.created,d.status,d.revision,d.draft->>'title' as title,d.updated,d.terms,d.parent,d.sent,d.expires,d.completed,d.hold,d.erase_at as "eraseAt",m.name as owner,array(select d.draft->'parties'->idx->>'name' from decisions where doc=d.id and nonce is not null order by idx) as waiting from docs d join members m on m.id=d.owner `;
export const memberSQL =
  "select m.id,m.org,m.name,m.email,m.role,m.suspended,s.name as workspace,m.mfa is not null as mfa from members m join spaces s on m.org=s.id ";
export const link = (nonce: string) =>
  origin + "/#/sign/" + nonce + "." + mac("sign:" + nonce);
