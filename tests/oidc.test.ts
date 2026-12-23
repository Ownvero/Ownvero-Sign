import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import {
  generateKeyPairSync,
  createHash,
  sign,
  randomBytes,
} from "node:crypto";
import { Secret, TOTP } from "otpauth";
import express from "express";
const target = process.env.OIDC_TEST_URL;
if (target) {
  assert.equal(new URL(target).pathname, "/ownvero_sign_oidc_test");
  process.env.DATABASE_URL = target;
}
process.env.SECRET = randomBytes(32).toString("hex");
process.env.OIDC_CLIENT_ID = "local-client";
process.env.OIDC_CLIENT_SECRET = "fixture-secret";
const issuer = "https://fixture.invalid/tenant";
process.env.OIDC_ISSUER = issuer;
const { oidc, identitySettings } = await import("../server/oidc.js");
const { pool, sha, password, encrypt, origin } =
  await import("../server/db.js");

test("only an explicitly configured HTTPS issuer is accepted", () => {
  assert.ok(identitySettings());
  for (const invalid of [
    "http://identity.invalid",
    "https://u:p@example.invalid",
    "https://example.invalid/?issuer=test",
    "https://example.invalid/.well-known/openid-configuration",
    "not an issuer",
  ]) {
    process.env.OIDC_ISSUER = invalid;
    assert.equal(identitySettings(), null);
  }
  process.env.OIDC_ISSUER = issuer;
});

test(
  "local signed OIDC responses require deliberate linking, signed tokens and a separate local factor",
  { skip: !target },
  async (t) => {
    await pool.query(await readFile("server/oidc.sql", "utf8"));
    const app = express();
    app.use(express.json());
    oidc(app);
    app.use(
      (
        error: Error & { status?: number },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.sendStatus(error.status || 400);
      },
    );
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api/oidc/`;
    const raw = randomBytes(24).toString("hex"),
      email = `${raw}@example.org`;
    const pass = randomBytes(20).toString("hex");
    const org = (
      await pool.query(
        "insert into spaces(name) values('Local identity test') returning id",
      )
    ).rows[0].id;
    const member = async (mail: string) =>
      (
        await pool.query(
          "insert into members(org,name,email,password,role) values($1,'Tester',$2,$3,'owner') returning id",
          [org, mail, await password(pass)],
        )
      ).rows[0].id;
    const first = await member(email),
      other = await member(`b${email}`);
    await pool.query(
      "insert into sessions(hashed,member) values($1,$2),($3,$4)",
      [sha(raw), first, sha(`other${raw}`), other],
    );
    t.after(async () => {
      server.close();
      await pool.query("delete from sessions where member in ($1,$2)", [
        first,
        other,
      ]);
      await pool.query("delete from members where org=$1", [org]);
      await pool.query("delete from spaces where id=$1", [org]);
      await pool.end();
    });
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const jwk = {
      ...publicKey.export({ format: "jwk" }),
      kid: "fixture",
      use: "sig",
      alg: "RS256",
    };
    let auth = new URL(issuer),
      tamper = "",
      exchanges = 0;
    const local = globalThis.fetch;
    t.mock.method(
      globalThis,
      "fetch",
      async (url: string, init: RequestInit) => {
        assert.ok(url.startsWith(`${issuer}/`));
        if (url.endsWith("openid-configuration"))
          return Response.json({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            jwks_uri: `${issuer}/keys`,
            response_types_supported: ["code"],
            subject_types_supported: ["public"],
            id_token_signing_alg_values_supported: ["RS256"],
            code_challenge_methods_supported: ["S256"],
          });
        if (url.endsWith("/keys")) return Response.json({ keys: [jwk] });
        assert.equal(url, `${issuer}/token`);
        exchanges++;
        const verifier = new URLSearchParams(String(init.body)).get(
          "code_verifier",
        );
        assert.ok(verifier);
        assert.equal(
          createHash("sha256").update(verifier).digest("base64url"),
          auth.searchParams.get("code_challenge"),
        );
        const now = Math.floor(Date.now() / 1000);
        const encode = (value: object) =>
          Buffer.from(JSON.stringify(value)).toString("base64url");
        const header = encode({ alg: "RS256", kid: "fixture" });
        const body = encode({
          iss: issuer,
          sub: "fixed-subject",
          email,
          email_verified: true,
          aud: tamper === "aud" ? "different" : "local-client",
          iat: now,
          exp: now + 300,
          nonce: tamper === "nonce" ? "other" : auth.searchParams.get("nonce"),
        });
        const data = `${header}.${body}`;
        const signature = sign(
          "RSA-SHA256",
          Buffer.from(tamper === "signature" ? "different" : data),
          privateKey,
        );
        return Response.json({
          access_token: "fixture",
          token_type: "Bearer",
          expires_in: 300,
          id_token: `${data}.${signature.toString("base64url")}`,
        });
      },
    );
    const post = (path: string, cookie = "", body = {}) =>
      local(base + path, {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const token = (r: Response) =>
      r.headers.get("set-cookie")?.split(";")[0] || "";
    const start = async (user?: string) => {
      const result = await post(
        user ? "link" : "start",
        user ? `ownvero_sign=${user}` : "",
        user ? { password: pass, consent: true } : {},
      );
      assert.equal(result.status, 200);
      auth = new URL((await result.json()).url);
      assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
      return token(result);
    };
    const callback = (cookie: string) =>
      local(
        `${base}callback?code=fixture&state=${auth.searchParams.get("state")}`,
        { headers: { cookie }, redirect: "manual" },
      );
    assert.equal((await post("link")).status, 401);
    const expired = await start();
    await pool.query(
      "update oidc_states set expires=now()-interval '1 second' where hashed=$1",
      [sha(auth.searchParams.get("state") || "")],
    );
    assert.equal(
      (await callback(expired)).headers.get("location"),
      "/#/Home/sso-error",
    );
    await pool.query("delete from oidc_states where hashed=$1", [
      sha(auth.searchParams.get("state") || ""),
    ]);
    const unlinked = await start();
    await callback("");
    assert.equal(exchanges, 0);
    assert.equal(
      (await callback(unlinked)).headers.get("location"),
      "/#/Home/sso-error",
    );
    const linked = await start(raw);
    assert.equal(
      (await callback(linked)).headers.get("location"),
      "/#/Settings",
    );
    assert.equal(
      (await callback(linked)).headers.get("location"),
      "/#/Home/sso-error",
    );
    assert.equal(
      (await callback(await start(`other${raw}`))).headers.get("location"),
      "/#/Settings/sso-error",
    );
    for (tamper of ["nonce", "aud", "signature"])
      assert.equal(
        (await callback(await start())).headers.get("location"),
        "/#/Home/sso-error",
      );
    tamper = "";
    const login = await callback(await start());
    assert.match(login.headers.get("set-cookie") || "", /ownvero_sign=/);
    const factor = new TOTP({ secret: new Secret({ size: 20 }) });
    await pool.query("update members set mfa=$1 where id=$2", [
      encrypt(factor.secret.base32),
      first,
    ]);
    const pending = await callback(await start());
    assert.equal(pending.headers.get("location"), "/#/Home/sso-code");
    assert.doesNotMatch(pending.headers.get("set-cookie") || "", /ownvero_sign=/);
    const ticket =
      pending.headers
        .getSetCookie()
        .find((s) => s.startsWith("ownvero_sign_factor="))
        ?.split(";")[0] || "";
    assert.equal((await post("mfa", ticket, { code: "invalid" })).status, 401);
    const used = factor.generate();
    const done = await post("mfa", ticket, { code: used });
    assert.match(done.headers.get("set-cookie") || "", /ownvero_sign=/);
    assert.equal(
      (await post("mfa", ticket, { code: factor.generate() })).status,
      401,
    );
    const unlink = (code: string) =>
      post("unlink", `ownvero_sign=${raw}`, { consent: true, password: pass, code });
    assert.equal((await unlink(used)).status, 401);
    assert.equal(
      (await unlink(factor.generate({ timestamp: Date.now() + 30000 }))).status,
      200,
    );
    assert.equal(
      (await pool.query("select * from sessions where member=$1", [first]))
        .rowCount,
      1,
    );
    assert.equal(
      (await callback(await start())).headers.get("location"),
      "/#/Home/sso-error",
    );
  },
);
