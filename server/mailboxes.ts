import { createHash } from "node:crypto";
import type { Express } from "express";
import nodemailer from "nodemailer";
import { z } from "zod";
import { member, session } from "./auth.js";
import {
  check,
  decrypt,
  encrypt,
  one,
  origin,
  random,
  sha,
  smtp,
  tx,
  type DB,
} from "./db.js";

const providers = z.enum(["google", "microsoft"]);
type Provider = z.infer<typeof providers>;
type Message = {
  to: string;
  subject: string;
  text: string;
  messageId: string;
  attachments?: { filename: string; content: Buffer }[];
};
type Mailbox = {
  org: string;
  member: string;
  address: string;
  provider: Provider;
  credentials: string;
  issue: string | null;
};
type Credentials = { access: string; refresh: string; expires: number };
const callbackPath = "/api/mailboxes/callback/";
const callback = (p: Provider) => origin + callbackPath + p;
const googleSend = "https://www.googleapis.com/auth/gmail.send";
const microsoft = "https://login.microsoftonline.com/common/oauth2/v2.0/";
const providerInfo = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    profile: "https://openidconnect.googleapis.com/v1/userinfo",
    scope: `openid email ${googleSend}`,
    send: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
  },
  microsoft: {
    authorize: `${microsoft}authorize`,
    token: `${microsoft}token`,
    profile:
      "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName",
    scope: "offline_access User.Read Mail.Send",
    send: "https://graph.microsoft.com/v1.0/me/sendMail",
  },
};
function configured(p: Provider) {
  const prefix = p.toUpperCase();
  const id = process.env[`${prefix}_CLIENT_ID`],
    secret = process.env[`${prefix}_CLIENT_SECRET`];
  return id && secret ? { id, secret } : null;
}
export function authorization(p: Provider, state: string, verifier: string) {
  const settings = configured(p);
  check(settings, "Mailbox provider unavailable", 400);
  const url = new URL(providerInfo[p].authorize);
  url.search = new URLSearchParams({
    client_id: settings.id,
    response_type: "code",
    redirect_uri: callback(p),
    state,
    scope: providerInfo[p].scope,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: p === "google" ? "consent" : "select_account",
  }).toString();
  if (p === "google") url.searchParams.set("access_type", "offline");
  return url.href;
}
const request = (url: string, init: RequestInit) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(8000), redirect: "error" });
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function grant(
  p: Provider,
  fields: Record<string, string>,
): Promise<Credentials> {
  const settings = configured(p);
  check(settings, "Mailbox provider unavailable");
  const response = await request(providerInfo[p].token, {
    method: "POST",
    body: new URLSearchParams({
      ...fields,
      client_id: settings.id,
      client_secret: settings.secret,
    }),
  });
  if (!response.ok) throw new Error("Reconnect the mailbox.");
  const data = z
    .object({
      access_token: z.string().min(1),
      refresh_token: z.string().min(1).optional(),
      expires_in: z.number().positive(),
      scope: z.string().optional(),
    })
    .parse(await response.json());
  if (
    data.scope &&
    !data.scope
      .split(" ")
      .some(
        (scope) =>
          scope === (p === "google" ? googleSend : "Mail.Send") ||
          (p === "microsoft" &&
            scope === "https://graph.microsoft.com/Mail.Send"),
      )
  )
    throw new Error("Sending permission missing");
  const refresh = data.refresh_token || fields.refresh_token;
  check(refresh, "Reconnect the mailbox and grant offline access.");
  return {
    access: data.access_token,
    refresh,
    expires: Date.now() + data.expires_in * 1000,
  };
}
async function address(p: Provider, token: string) {
  const result = await request(providerInfo[p].profile, {
    headers: auth(token),
  });
  check(result.ok, "Unable to confirm sender");
  const body = await result.json();
  if (p === "google")
    check(body.email_verified === true, "Verified mailbox required");
  return z
    .email()
    .parse(p === "google" ? body.email : body.mail || body.userPrincipalName);
}

export async function sendMessage(
  p: Provider,
  from: string,
  token: string,
  message: Message,
) {
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const { message: raw } = await transport.sendMail({
    ...message,
    to: z.email().parse(message.to),
    from: z.email().parse(from),
  });
  const google = p === "google";
  const response = await request(providerInfo[p].send, {
    method: "POST",
    headers: {
      ...auth(token),
      "content-type": google ? "application/json" : "text/plain",
    },
    body: google
      ? JSON.stringify({ raw: raw.toString("base64url") })
      : raw.toString("base64"),
  });
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403)
    throw new Error("Reconnect the mailbox.");
  if (response.status !== (google ? 200 : 202))
    throw new Error("Provider did not accept the message.");
}

export async function mailAvailable(db: DB, org: string) {
  return (
    smtp ||
    Boolean(await one(db, "select org from mailboxes where org=$1", [org]))
  );
}
export async function documentMail(db: DB, doc: string) {
  return (
    smtp ||
    Boolean(
      await one(
        db,
        "select b.org from mailboxes b join docs d on d.org=b.org where d.id=$1",
        [doc],
      ),
    )
  );
}

type Identity = Pick<Mailbox, "org" | "member" | "provider" | "address">;
function credentialBinding(box: Identity) {
  const client = configured(box.provider);
  check(client, "Mailbox provider unavailable");
  return sha(
    JSON.stringify([box.org, box.member, box.provider, box.address, client.id]),
  );
}
function protect(box: Identity, values: Credentials) {
  return encrypt(
    JSON.stringify({ ...values, binding: credentialBinding(box) }),
  );
}
function unlock(box: Mailbox): Credentials {
  const values = JSON.parse(decrypt(box.credentials));
  check(
    values.binding === credentialBinding(box),
    "Reauthorise this installation",
  );
  return values;
}

export async function deliverMailbox(doc: string, message: Message) {
  const delivery = await tx(async (db) => {
    const box = await one<Mailbox>(
      db,
      "select b.* from mailboxes b join docs d on d.org=b.org where d.id=$1 for update of b",
      [doc],
    );
    if (!box) return "smtp";
    let credentials: Credentials | undefined;
    try {
      check(
        await one(
          db,
          "select id from members where id=$1 and org=$2 and role='owner'",
          [box.member, box.org],
        ),
      );
      credentials = unlock(box);
      if (credentials.expires < Date.now() + 90_000) {
        credentials = await grant(box.provider, {
          grant_type: "refresh_token",
          refresh_token: credentials.refresh,
        });
        await db.query("update mailboxes set credentials=$2 where org=$1", [
          box.org,
          protect(box, credentials),
        ]);
      }
      await sendMessage(box.provider, box.address, credentials.access, message);
      await db.query("update mailboxes set issue=null where org=$1", [box.org]);
      return "sent";
    } catch (error) {
      const issue =
        error instanceof Error && error.message === "Reconnect the mailbox."
          ? error.message
          : "Delivery failed. Check permissions, message size and service availability.";
      if (credentials && issue.startsWith("Reconnect"))
        await db.query("update mailboxes set credentials=$2 where org=$1", [
          box.org,
          protect(box, { ...credentials, expires: 0 }),
        ]);
      await db.query("update mailboxes set issue=$2 where org=$1", [
        box.org,
        issue,
      ]);
      return "failed";
    }
  });
  if (delivery === "failed") throw new Error("Mailbox delivery failed");
  return delivery === "sent";
}

const cookie = {
  httpOnly: true,
  secure: origin.startsWith("https:"),
  sameSite: "lax" as const,
  path: callbackPath,
};
export function mailboxes(app: Express) {
  app.get(
    "/api/mailboxes",
    member("owner", async (db, u) => ({
      providers: providers.options.filter(configured),
      connected:
        (await one(
          db,
          "select address,provider,issue from mailboxes where org=$1",
          [u.org],
        )) || null,
    })),
  );
  app.post(
    "/api/mailboxes/start",
    member("owner", async (db, u, req) => {
      const { provider } = z
        .strictObject({ provider: providers, consent: z.literal(true) })
        .parse(req.body);
      check(
        !(await one(db, "select org from mailboxes where org=$1", [u.org])),
        "Disconnect the existing mailbox first.",
        409,
      );
      const state = random(),
        verifier = random(),
        browser = random(),
        url = authorization(provider, state, verifier);
      await db.query(
        "delete from mailbox_states where org=$1 or expires<=now()",
        [u.org],
      );
      await db.query(
        "insert into mailbox_states(hashed,org,member,session_hash,provider,browser_hash,verifier) values($1,$2,$3,$4,$5,$6,$7)",
        [
          sha(state),
          u.org,
          u.id,
          session(req),
          provider,
          sha(browser),
          encrypt(verifier),
        ],
      );
      req.res?.cookie("ownvero_sign_oauth", browser, { ...cookie, maxAge: 600000 });
      return { url };
    }),
  );
  app.get(`${callbackPath}:provider`, async (req, res) => {
    const provider = providers.safeParse(req.params.provider);
    const query = z
      .object({
        code: z.string().min(1).max(8192),
        state: z.string().length(43),
      })
      .safeParse(req.query);
    const browser = req
      .get("cookie")
      ?.match(/(?:^|; )ownvero_sign_oauth=([\w-]+)/)?.[1];
    const failure = "/#/Settings/mailbox-error";
    if (!provider.success || !query.success || !browser)
      return res.redirect(303, failure);
    const p = provider.data;
    const linked = await tx(async (db) => {
      const state = await one(
        db,
        `delete from mailbox_states a using sessions s,members m
   where a.hashed=$1 and a.provider=$2 and a.browser_hash=$3 and a.expires>now()
   and s.hashed=a.session_hash and s.member=a.member and s.expires>now() and s.seen>now()-interval '1 hour'
   and m.id=a.member and m.org=a.org and m.role='owner' returning a.*`,
        [sha(query.data.state), p, sha(browser)],
      );
      if (!state) return false;
      try {
        const tokens = await grant(p, {
          grant_type: "authorization_code",
          redirect_uri: callback(p),
          code_verifier: decrypt(state.verifier),
          code: query.data.code,
        });
        const sender = await address(p, tokens.access);
        const result = await db.query(
          "insert into mailboxes(org,member,provider,address,credentials) values($1,$2,$3,$4,$5) on conflict (org) do nothing",
          [
            state.org,
            state.member,
            p,
            sender,
            protect(
              {
                org: state.org,
                member: state.member,
                provider: p,
                address: sender,
              },
              tokens,
            ),
          ],
        );
        return result.rowCount === 1;
      } catch {
        return false;
      }
    });
    if (linked) res.clearCookie("ownvero_sign_oauth", cookie);
    res.redirect(303, linked ? "/#/Settings" : failure);
  });
  app.post(
    "/api/mailboxes/disconnect",
    member("owner", async (db, u) => {
      await db.query("delete from mailbox_states where org=$1", [u.org]);
      const box = await one<Mailbox>(
        db,
        "delete from mailboxes where org=$1 returning *",
        [u.org],
      );
      if (box?.provider === "google") {
        try {
          const revoke = await request("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            body: new URLSearchParams({ token: unlock(box).refresh }),
          });
          return { revoked: revoke.ok };
        } catch {
          return { revoked: false };
        }
      }
      return { revoked: false };
    }),
  );
}
