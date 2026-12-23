import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import * as client from "openid-client";
import { z } from "zod";
import { member, session, verifyMfa } from "./auth.js";
import {
  check,
  decrypt,
  encrypt,
  equal,
  one,
  origin,
  password,
  Problem,
  random,
  sha,
  tx,
  type DB,
} from "./db.js";

const prefix = "/api/oidc";
const redirect = `${origin + prefix}/callback`;
const secure = origin.startsWith("https:");
const cookie = { secure, httpOnly: true, sameSite: "strict" as const };
const stateCookie = {
  ...cookie,
  sameSite: "lax" as const,
  path: `${prefix}/callback`,
};
const factorCookie = { ...cookie, path: `${prefix}/mfa` };

function endpoint(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error("Invalid identity endpoint");
  return url;
}
export function identitySettings() {
  const {
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: id,
    OIDC_CLIENT_SECRET: secret,
  } = process.env;
  if (!issuer || !id || !secret) return null;
  try {
    const parsed = endpoint(issuer);
    if (
      !issuer.startsWith("https://") ||
      parsed.search ||
      issuer.includes("/.well-known/") ||
      issuer.includes("?") ||
      issuer.includes("#")
    )
      return null;
    return {
      issuer,
      id,
      secret,
      hash: sha(JSON.stringify([issuer, id, redirect])),
    };
  } catch {
    return null;
  }
}
type Settings = NonNullable<ReturnType<typeof identitySettings>>;
async function discover(settings: Settings) {
  try {
    const config = await client.discovery(
      new URL(settings.issuer),
      settings.id,
      { id_token_signed_response_alg: "RS256" },
      client.ClientSecretBasic(settings.secret),
      { timeout: 6, execute: [client.enableNonRepudiationChecks] },
    );
    const metadata = config.serverMetadata();
    if (metadata.issuer !== settings.issuer) throw new Error();
    for (const url of [
      metadata.authorization_endpoint,
      metadata.token_endpoint,
      metadata.jwks_uri,
    ])
      endpoint(url || "");
    return config;
  } catch {
    throw new Problem(503, "Single sign-on is unavailable. Use local sign in.");
  }
}
async function begin(db: DB, req: Request, res: Response, id?: string) {
  const settings = identitySettings();
  check(settings, "Single sign-on is disabled", 404);
  const config = await discover(settings);
  const verifier = client.randomPKCECodeVerifier(),
    state = client.randomState(),
    nonce = client.randomNonce(),
    browser = random();
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid",
    nonce,
    state,
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    ...(id ? { prompt: "login" } : {}),
  });
  await db.query("delete from oidc_states where expires<=now() or member=$1", [
    id ?? null,
  ]);
  await db.query("delete from oidc_factors where expires<=now()");
  await db.query(
    "insert into oidc_states(hashed,browser_hash,client_hash,verifier,nonce,member,session_hash) values($1,$2,$3,$4,$5,$6,$7)",
    [
      sha(state),
      sha(browser),
      settings.hash,
      encrypt(verifier),
      nonce,
      id ?? null,
      id ? session(req) : null,
    ],
  );
  res.cookie("ownvero_sign_oidc", browser, { ...stateCookie, maxAge: 300000 });
  return { url: url.href };
}
async function reauthenticate(db: DB, id: string, req: Request) {
  const input = z
    .object({
      password: z.string().min(1).max(256),
      code: z.string().max(12).optional(),
      consent: z.literal(true),
    })
    .parse(req.body);
  const user = await one(
    db,
    "select email,password,mfa from members where id=$1 for update",
    [id],
  );
  check(
    user &&
      equal(
        user.password,
        await password(input.password, user.password.split(".")[0]),
      ),
    "Check your password",
    401,
  );
  if (user.mfa) await verifyMfa(db, id, user.email, user.mfa, input.code || "");
}

async function issue(db: DB, id: string) {
  const raw = random();
  await db.query("insert into sessions(hashed,member) values($1,$2)", [
    sha(raw),
    id,
  ]);
  return raw;
}

async function finish(req: Request, res: Response) {
  const failed = "/#/Home/sso-error";
  const settings = identitySettings();
  const browser = req
    .get("cookie")
    ?.match(/(?:^|; )ownvero_sign_oidc=([\w-]+)/)?.[1];
  const state = req.query.state;
  if (!settings || !browser || typeof state !== "string" || !state)
    return failed;
  // Commit consumption before any external call. A failed exchange cannot be replayed.
  const pending = await tx((db) =>
    one(
      db,
      "delete from oidc_states where hashed=$1 and browser_hash=$2 and client_hash=$3 and expires>now() returning *",
      [sha(state), sha(browser), settings.hash],
    ),
  );
  if (!pending) return failed;
  res.clearCookie("ownvero_sign_oidc", stateCookie);
  const failure = pending.member ? "/#/Settings/sso-error" : failed;
  try {
    const current = new URL(redirect);
    current.search = new URL(req.originalUrl, origin).search;
    const tokens = await client.authorizationCodeGrant(
      await discover(settings),
      current,
      {
        expectedState: state,
        expectedNonce: pending.nonce,
        pkceCodeVerifier: decrypt(pending.verifier),
        idTokenExpected: true,
      },
    );
    const claims = tokens.claims();
    if (
      !claims ||
      claims.iss !== settings.issuer ||
      !claims.sub ||
      claims.sub.length > 255
    )
      return failure;
    const pair = [claims.iss, claims.sub];
    if (pending.member) {
      const linked = await tx(async (db) => {
        const live = await one(
          db,
          "select member from sessions where hashed=$1 and member=$2 and expires>now() and seen>now()-interval '1 hour' for update",
          [pending.session_hash, pending.member],
        );
        if (!live) return false;
        const row = await db.query(
          "insert into oidc_links(issuer,subject,member) values($1,$2,$3) on conflict do nothing",
          [...pair, pending.member],
        );
        return row.rowCount === 1;
      });
      return linked ? "/#/Settings" : failure;
    }
    const result = await tx(async (db) => {
      const user = await one(
        db,
        "select m.id,m.mfa from oidc_links l join members m on m.id=l.member where l.issuer=$1 and l.subject=$2 and not m.suspended for update",
        pair,
      );
      if (!user) return null;
      if (!user.mfa) return { session: await issue(db, user.id) };
      const ticket = random();
      await db.query(
        "insert into oidc_factors(hashed,member,client_hash) values($1,$2,$3)",
        [sha(ticket), user.id, settings.hash],
      );
      return { ticket };
    });
    if (!result) return failure;
    if (result.ticket) {
      res.cookie("ownvero_sign_factor", result.ticket, {
        ...factorCookie,
        maxAge: 180000,
      });
      return "/#/Home/sso-code";
    }
    res.cookie("ownvero_sign", result.session, { ...cookie, maxAge: 43200000 });
    return "/#/Home";
  } catch {
    return failure;
  }
}

export function oidc(app: Express) {
  app.use(
    prefix,
    rateLimit({
      windowMs: 60000,
      max: 35,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Too many sign-in attempts. Try again shortly." },
    }),
  );
  app.get(prefix, (_req, res) => {
    res.json({ enabled: Boolean(identitySettings()) });
  });
  app.post(`${prefix}/start`, async (req, res) => {
    check(!req.get("authorization") && req.get("origin") === origin);
    res.json(await tx((db) => begin(db, req, res)));
  });
  app.get(
    `${prefix}/link`,
    member("read", async (db, u) => ({
      enabled: Boolean(identitySettings()),
      issuer:
        (await one(db, "select issuer from oidc_links where member=$1", [u.id]))
          ?.issuer ?? null,
      factor: u.mfa,
    })),
  );
  app.post(
    `${prefix}/link`,
    member("read", async (db, u, req) => {
      await reauthenticate(db, u.id, req);
      check(
        !(await one(db, "select member from oidc_links where member=$1", [
          u.id,
        ])),
        "Unlink your current identity first.",
        409,
      );
      check(req.res);
      return begin(db, req, req.res, u.id);
    }),
  );
  app.post(
    `${prefix}/unlink`,
    member("read", async (db, u, req) => {
      await reauthenticate(db, u.id, req);
      await db.query("delete from oidc_states where member=$1", [u.id]);
      await db.query("delete from oidc_links where member=$1", [u.id]);
      await db.query("delete from sessions where member=$1 and hashed<>$2", [
        u.id,
        session(req),
      ]);
      return {};
    }),
  );
  app.get(`${prefix}/callback`, async (req, res) => {
    res.redirect(303, await finish(req, res));
  });
  app.post(`${prefix}/mfa`, async (req, res) => {
    const ticket = req
      .get("cookie")
      ?.match(/(?:^|; )ownvero_sign_factor=([\w-]+)/)?.[1];
    const settings = identitySettings();
    check(
      ticket &&
        settings &&
        !req.get("authorization") &&
        req.get("origin") === origin,
      "Restart sign-in.",
      401,
    );
    const hashed = sha(ticket);
    const raw = await tx(async (db) => {
      const row = await one(
        db,
        `select f.member,m.email,m.mfa from oidc_factors f join members m on m.id=f.member
    where not m.suspended and f.hashed=$1 and f.client_hash=$2 and f.expires>now() and f.attempts<5 for update`,
        [hashed, settings.hash],
      );
      if (!row?.mfa) return null;
      try {
        await verifyMfa(
          db,
          row.member,
          row.email,
          row.mfa,
          z.string().max(12).parse(req.body.code),
        );
      } catch (e) {
        if (!(e instanceof Problem || e instanceof z.ZodError)) throw e;
        await db.query(
          "update oidc_factors set attempts=attempts+1 where hashed=$1",
          [hashed],
        );
        return null;
      }
      await db.query("delete from oidc_factors where hashed=$1", [hashed]);
      return issue(db, row.member);
    });
    check(raw, "Check your authenticator code or restart sign-in.", 401);
    res
      .clearCookie("ownvero_sign_factor", factorCookie)
      .cookie("ownvero_sign", raw, { ...cookie, maxAge: 43200000 })
      .json({ ok: true });
  });
}
