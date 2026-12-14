import { strict as assert } from "node:assert";
import { verify } from "node:crypto";
import { test } from "node:test";
import { browser, register, reviewed } from "./http.js";
import { pool, random, sha } from "../server/db.js";
import { verifyReceipt } from "../scripts/verify.js";
import { consent } from "../shared/model.js";

async function prepare() {
  const owner = await register();
  const draft = {
    title: "Two decisions",
    body: "Confirm",
    parties: ["Jay", "Rae"].map((name, i) => ({
      name,
      email: name.toLowerCase() + "@example.org",
      order: i + 1,
      otp: false,
      role: "signer",
    })),
  };
  const { id } = await owner("documents", { draft }),
    path = "documents/" + id;
  const digest = await reviewed(owner, path);
  await owner(path + "/route", { revision: 1, reviewed: digest });
  async function participant() {
    const guest = browser(),
      { links } = await owner(path);
    const token = links[0].url.split("/").at(-1);
    const { retrieval, name } = await guest("recipient/open", { token });
    assert.match(retrieval, /^[\w-]{43}\.[\w-]{43}$/);
    return {
      guest,
      token,
      retrieval,
      act: { token, retrieval, mark: name, digest, consent, answers: {} },
    };
  }
  return { owner, id, path, digest, participant };
}

test("every signer can recover a separate signed receipt and resume a lost final download, without replaying authority", async () => {
  const { owner, id, path, digest, participant } = await prepare();
  const early = await participant();
  const key = { retrieval: early.retrieval };
  await early.guest("recipient/receipt", key, 410);
  await early.guest(
    "recipient/act",
    { ...early.act, retrieval: random() + "." + random() },
    400,
  );
  await early.guest("recipient/act", early.act);
  // No response state from the decision is needed to continue on a different device.
  const other = browser();
  const waiting = await other("recipient/receipt", key);
  const evidence = JSON.parse(waiting.payload);
  assert.equal(evidence.source, digest);
  assert.equal(evidence.email, "jay@example.org");
  assert.equal(waiting.payload.includes("rae@example.org"), false);
  assert.equal(evidence.final, undefined);
  const { publicKey } = await owner("public-key");
  assert.ok(
    verify(
      null,
      Buffer.from(waiting.payload),
      publicKey,
      Buffer.from(waiting.signature, "base64"),
    ),
  );
  await other("recipient/retrieve", key, 409);
  await other("recipient/open", { token: early.retrieval }, 410);
  const late = await participant();
  await late.guest(
    "recipient/act",
    { ...late.act, retrieval: early.retrieval },
    400,
  );
  const signed = await late.guest("recipient/act", late.act);
  const once = await late.guest("recipient/copy", { ticket: signed.download });
  await late.guest("recipient/copy", { ticket: signed.download }, 410);
  for (const { retrieval } of [early, late]) {
    const receipt = await other("recipient/receipt", { retrieval });
    assert.equal(JSON.parse(receipt.payload).final, sha(once));
    assert.equal(verifyReceipt(receipt, publicKey, once).id, id);
    assert.throws(() =>
      verifyReceipt(receipt, publicKey, Buffer.from("wrong")),
    );
    assert.throws(() =>
      verifyReceipt(
        { ...receipt, payload: receipt.payload + " " },
        publicKey,
        once,
      ),
    );
    assert.equal(JSON.stringify(await owner(path)).includes(retrieval), false);
    assert.deepEqual(await other("recipient/retrieve", { retrieval }), once);
    assert.deepEqual(await other("recipient/retrieve", { retrieval }), once);
  }
  await pool.query(
    "update decisions set retrieval_tag='changed' where doc=$1 and idx=0",
    [id],
  );
  await other("recipient/retrieve", key, 410);
  await pool.query(
    "update docs set completed=now()-interval '31 days' where id=$1",
    [id],
  );
  await other("recipient/receipt", { retrieval: late.retrieval }, 410);
});

test("void revokes earlier retrieval credentials", async () => {
  const { owner, path, participant } = await prepare();
  const { guest, retrieval, act } = await participant();
  await guest("recipient/act", act);
  await guest("recipient/receipt", { retrieval });
  await owner(path + "/void", {});
  await guest("recipient/receipt", { retrieval }, 410);
  await guest("recipient/retrieve", { retrieval }, 410);
});
