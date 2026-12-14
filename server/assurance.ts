import { assurances, type Draft, type Party } from "../shared/model.js";
import { verifyMfa } from "./auth.js";
import { check, equal, mac, one, Problem, type DB, type Doc } from "./db.js";

export function enabledPolicies() {
  const setting = process.env.SIGNING_POLICIES;
  if (setting === undefined) return [...assurances];
  const choices = setting.split(",").map((v) => v.trim());
  // A configuration error must never silently switch a deployment to manual handoff.
  if (choices.some((v) => !assurances.some((option) => option === v)))
    return [];
  return assurances.filter((p) => choices.includes(p));
}

export async function checkPolicy(db: DB, org: string, draft: Draft) {
  const policy = draft.assurance ?? "handoff";
  check(
    enabledPolicies().includes(policy),
    "Choose a signing policy allowed by this installation.",
  );
  if (policy === "member") {
    const recipients = draft.parties
      .filter((p) => p.role !== "copy")
      .map((p) => p.email);
    const members = await db.query(
      "select id from members where org=$1 and email=any($2::text[]) and not suspended and mfa is not null",
      [org, recipients],
    );
    check(
      members.rowCount === recipients.length,
      "Every decision requires an active member of this workspace with an enrolled authenticator.",
      400,
    );
  }
}

// A fresh, single-use TOTP unlocks the review. Bind the short-lived grant to
// the current recipient, link, member and enrolled factor on every later call.
export async function authenticateMember(
  db: DB,
  d: Doc,
  p: Party,
  nonce: string,
  action: string,
  body: Record<string, unknown>,
) {
  const member = await one(
    db,
    "select id,mfa from members where org=$1 and email=$2 and not suspended and mfa is not null for update",
    [d.org, p.email],
  );
  if (!member) return false;
  const tag = (expires: number) =>
    mac(
      JSON.stringify([
        "signing-factor/v1",
        nonce,
        d.commitment,
        member.id,
        member.mfa,
        expires,
      ]),
    );
  if (action === "open") {
    if (
      typeof body.authenticator !== "string" ||
      !/^\d{6}$/.test(body.authenticator)
    )
      return false;
    try {
      await verifyMfa(db, member.id, p.email, member.mfa, body.authenticator);
    } catch (e) {
      if (e instanceof Problem && e.status === 401) return false;
      throw e;
    }
    const expires = Date.now() + 600000;
    return expires + "." + tag(expires);
  }
  if (
    typeof body.factor !== "string" ||
    !/^\d{13}\.[\w-]{43}$/.test(body.factor)
  )
    return false;
  const [expires, signature] = body.factor.split(".");
  return +expires > Date.now() && equal(signature, tag(+expires));
}
