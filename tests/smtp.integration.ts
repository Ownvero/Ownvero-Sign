import { test } from "node:test";
import { TOTP, Secret } from "otpauth";
import { SMTPServer } from "smtp-server";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { consent } from "../shared/model.js";
test(
  "real local SMTP, transient failure, worker crash lease, OTP and completed copy",
  { skip: !process.env.SMTP_TEST_URL },
  async (t) => {
    const inbox: string[] = [];
    let fail = true;
    const sink = new SMTPServer({
      disabledCommands: ["AUTH", "STARTTLS"],
      onData(stream, _session, callback) {
        let raw = "";
        stream.on("data", (chunk) => {
          raw += chunk.toString();
        });
        stream.on("end", () => {
          if (fail) {
            fail = false;
            callback(Error("Temporary failure"));
            return;
          }
          inbox.push(raw);
          callback();
        });
      },
    });
    sink.listen(0, "127.0.0.1");
    await once(sink.server, "listening");
    t.after(() => sink.close());
    const port = (sink.server.address() as { port: number }).port;
    const db = process.env.SMTP_TEST_URL || "";
    assert.equal(new URL(db).pathname, "/ownvero_sign_smtp_test");
    Object.assign(process.env, {
      DATABASE_URL: db,
      SMTP_URL: "smtp://127.0.0.1:" + port,
      MAIL_FROM: "sender@example.org",
      WEBHOOK_URL: "",
      SEAL_PATH: "",
    });
    const { app } = await import("../server/app.js");
    const { init, pool, sha } = await import("../server/db.js");
    const { tick } = await import("../server/jobs.js");
    process.env.ALLOW_MULTIPLE_WORKSPACES = "true";
    await init();
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(async () => {
      server.close();
      await pool.end();
    });
    const url =
      "http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/api/";
    let cookie = "";
    const send = async (path: string, body?: unknown, status = 200) => {
      const res = await fetch(url + path, {
        headers: {
          origin: process.env.APP_URL || "",
          cookie: path.startsWith("recipient/") ? "" : cookie,
          "content-type": "application/json",
        },
        method: body ? "POST" : "GET",
        body: JSON.stringify(body),
      });
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      assert.equal(res.status, status, path);
      if (path === "preview") return sha(Buffer.from(await res.arrayBuffer()));
      return res.json();
    };
    const password = randomUUID();
    await send("setup", {
      key: process.env.SETUP_KEY,
      name: "Alex",
      email: randomUUID() + "@example.org",
      workspace: "Local team",
      password,
    });
    const { id } = await send("documents", {
      draft: {
        title: "Consent form",
        body: "Example",
        parties: [
          {
            name: "Lee",
            role: "signer",
            order: 1,
            otp: true,
            email: "lee@example.org",
          },
        ],
      },
    });
    const path = "documents/" + id;
    await send(path + "/route", {
      revision: 1,
      reviewed: await send("preview", (await send(path)).draft),
    });
    await tick();
    const d = await send(path);
    assert.equal(d.deliveries[0].state, "Retry");
    const token = d.links[0].url.split("/").at(-1);
    await pool.query(
      "update jobs set state='Sending',available=now()-interval '3 minutes' where doc=$1",
      [id],
    );
    await Promise.all([tick(), tick()]);
    assert.equal(inbox.length, 1);
    assert.equal((await send(path)).deliveries[0].state, "Delivered");
    await send("recipient/open", { token, otp: "wrong" }, 403);
    await send("recipient/otp", { token });
    await tick();
    const otp = inbox.at(-1)?.match(/one-time code is (\d{6})/)?.[1];
    assert.ok(otp);
    const { digest } = await send("recipient/open", { token, otp });
    await send("recipient/act", {
      token,
      otp,
      digest,
      consent,
      mark: "Lee",
      answers: {},
    });
    await send(
      "recipient/act",
      { token, otp, digest, consent, mark: "Lee", answers: {} },
      410,
    );
    const stored = await pool.query("select final from docs where id=$1", [id]);
    await pool.query("update docs set final=$2 where id=$1", [
      id,
      Buffer.from("replaced"),
    ]);
    await tick();
    const sentAfterTamper = inbox.length;
    await pool.query("update docs set final=$2 where id=$1", [
      id,
      stored.rows[0].final,
    ]);
    assert.equal(
      sentAfterTamper,
      2,
      "altered final must never leave the outbox",
    );
    await pool.query(
      "update jobs set available=now() where doc=$1 and kind='Completed copy'",
      [id],
    );
    await tick();
    assert.equal(inbox.length, 3);
    assert.match(inbox[2], /application\/pdf/);
    const duplicate = await send("documents", {
      draft: {
        title: "Replacement",
        body: "Check terms",
        parties: [
          {
            name: "Morgan",
            email: "morgan@example.org",
            role: "signer",
            otp: true,
            order: 1,
          },
        ],
      },
    });
    const request = "documents/" + duplicate.id;
    await send(request + "/route", {
      revision: 1,
      reviewed: await send("preview", (await send(request)).draft),
    });
    const link = (await send(request)).links[0].url.split("/").at(-1);
    await send("recipient/otp", { token: link });
    await send(request + "/resend", {});
    await tick();
    assert.equal(
      inbox.length,
      4,
      "suppress queued messages for replaced links and codes",
    );
    assert.equal(
      (await send(request)).deliveries.filter(
        (d: { state: string }) => d.state === "Cancelled",
      ).length,
      2,
    );
    await send(request + "/remind", {});
    await pool.query("update decisions set attempts=6 where doc=$1", [
      duplicate.id,
    ]);
    await tick();
    assert.equal(inbox.length, 4, "lockout must invalidate waiting reminders");
    await pool.query("update decisions set attempts=0 where doc=$1", [
      duplicate.id,
    ]);
    await send(request + "/remind", {});
    await send(request + "/void", {});
    await tick();
    assert.equal(inbox.length, 4, "voiding cancels queued recipient reminders");
    const { enqueue } = await import("../server/jobs.js");
    const { tx } = await import("../server/db.js");
    const {
      rows: [owner],
    } = await pool.query(
      "select m.email,m.id from members m join docs d on d.owner=m.id where d.id=$1",
      [id],
    );
    await tx((db) =>
      enqueue(db, id, owner.email, "Delegation requested", "Private proposal"),
    );
    await pool.query("update members set suspended=true where id=$1", [
      owner.id,
    ]);
    await tick();
    assert.equal(inbox.length, 4, "suspension cancels internal messages");
    await pool.query("update members set suspended=false where id=$1", [
      owner.id,
    ]);
    const {
      rows: [task],
    } = await pool.query(
      "insert into tasks(doc,title,due,assigned,done) values($1,'Notice',current_date,$2,true) returning id",
      [id, owner.email],
    );
    await tx((db) =>
      enqueue(
        db,
        id,
        owner.email,
        "Obligation due",
        "Private task",
        "task" + task.id,
      ),
    );
    await tick();
    assert.equal(inbox.length, 4, "finished tasks cancel queued reminders");
    await tx((db) =>
      enqueue(db, id, owner.email, "Renewal window", "Private renewal"),
    );
    await pool.query(
      "update jobs set kind='Completed copy',email='lee@example.org' where doc=$1 and kind='Renewal window'",
      [id],
    );
    await tick();
    assert.equal(
      inbox.length,
      4,
      "altered delivery metadata invalidates queued contents",
    );
    await tx((db) =>
      enqueue(db, id, owner.email, "Delegation requested", "Active owner"),
    );
    await tick();
    assert.equal(inbox.length, 5, "legitimate messages still deliver");
    const {
      rows: [overdue],
    } = await pool.query(
      "insert into tasks(doc,title,due,assigned,escalate,notified) values($1,'Overdue review',current_date-1,'absent@example.org',array[$2::text],true) returning id",
      [id, owner.email],
    );
    await Promise.all([tick(), tick()]);
    assert.equal(
      inbox.length,
      6,
      "one escalation per step despite concurrent workers",
    );
    assert.match(inbox.at(-1) || "", /Overdue review/);
    await pool.query("update tasks set done=true where id=$1", [overdue.id]);
    const pending = "escalate:" + task.id + ":1";
    await pool.query(
      "update tasks set due=current_date-1,escalate=array[$2::text] where id=$1",
      [task.id, owner.email],
    );
    await tx((db) =>
      enqueue(
        db,
        id,
        owner.email,
        "Overdue obligation",
        "Review no longer due",
        pending,
      ),
    );
    await tick();
    assert.equal(
      (await pool.query("select state from jobs where dedup=$1", [pending]))
        .rows[0].state,
      "Cancelled",
    );
    assert.equal(
      inbox.length,
      6,
      "a completed task cancels a queued escalation",
    );
    await t.test(
      "private delivery hides sender links and requires mailbox access, including personal forms",
      async () => {
        const draft = {
          title: "Member details",
          body: "Details",
          assurance: "email",
          parties: [
            {
              role: "signer",
              email: "visitor@example.org",
              name: "Visitor",
              order: 1,
              otp: false,
            },
          ],
        };
        const path = "documents/" + (await send("documents", { draft })).id;
        const reviewed = await send("preview", draft);
        const form = await send(path + "/form", { revision: 1, reviewed });
        const result = await send("public/start", {
          key: randomUUID(),
          token: form.token,
          name: "Jay",
          email: "jay@example.org",
          reviewed,
        });
        assert.deepEqual(result, { queued: true });
        await send(path + "/route", { revision: 1, reviewed });
        assert.deepEqual((await send(path)).links, []);
        await tick();
        const token = inbox
          .at(-1)
          ?.replace(/=\r?\n/g, "")
          .match(/#\/sign\/([\w-]{43}\.[\w-]{43})/)?.[1];
        assert.ok(token);
        assert.equal((await send("recipient/challenge", { token })).otp, true);
        await send("recipient/open", { token }, 403);
      },
    );
    await t.test(
      "member signing requires a separate enrolled TOTP and rejects replay and suspension",
      async () => {
        const draft = {
          title: "Board resolution",
          body: "Resolution",
          assurance: "member",
          parties: [
            {
              role: "signer",
              email: owner.email,
              name: "Owner",
              order: 1,
              otp: false,
            },
          ],
        };
        const path = "documents/" + (await send("documents", { draft })).id;
        const reviewed = await send("preview", draft);
        await send(path + "/route", { revision: 1, reviewed }, 400);
        const { secret } = await send("settings/factor", { password });
        const totp = new TOTP({ secret: Secret.fromBase32(secret) });
        await send("settings/confirm", { code: totp.generate() });
        await send(path + "/route", { revision: 1, reviewed });
        assert.deepEqual((await send(path)).links, []);
        await tick();
        const token = inbox
          .at(-1)
          ?.replace(/=\r?\n/g, "")
          .match(/#\/sign\/([\w-]{43}\.[\w-]{43})/)?.[1];
        assert.ok(token);
        const accept = {
          token,
          digest: reviewed,
          consent,
          mark: "Alex",
          answers: {},
        };
        await send("recipient/open", { token }, 403);
        await send("recipient/act", accept, 403);
        const authenticator = totp.generate({ timestamp: Date.now() + 30000 });
        const { factor } = await send("recipient/open", {
          token,
          authenticator,
        });
        assert.ok(factor);
        await send("recipient/open", { token, authenticator }, 403);
        await send("recipient/act", { ...accept, factor: factor + "A" }, 403);
        await pool.query("update members set suspended=true where id=$1", [
          owner.id,
        ]);
        await send("recipient/act", { ...accept, factor }, 403);
        await pool.query("update members set suspended=false where id=$1", [
          owner.id,
        ]);
        await send("recipient/act", { ...accept, factor });
        await send("recipient/act", { ...accept, factor }, 410);
        assert.ok(
          (await send(path + "/file/proof")).payload.includes(
            "member authenticator",
          ),
        );
        await tick();
      },
    );
    await t.test(
      "scheduled delivery withholds grants, respects void and dispatches once across competing workers",
      async () => {
        const base = {
          title: "Delivery time",
          body: "Scheduled services",
          assurance: "email",
          parties: [
            {
              role: "signer",
              email: "future@example.org",
              name: "Rey",
              order: 1,
              otp: false,
            },
          ],
        };
        const reviewed = await send("preview", base);
        async function schedule(deliverAt: string) {
          const draft = { ...base, deliverAt };
          const { id } = await send("documents", { draft }),
            path = "documents/" + id;
          await send(path + "/route", { revision: 1, reviewed });
          const doc = await send(path);
          assert.equal(doc.status, "Scheduled");
          assert.equal(
            (await send("v1/" + path + "/status")).status,
            "Scheduled",
          );
          assert.equal(
            (await send("v1/documents?status=Scheduled")).documents[0].id,
            id,
          );
          assert.deepEqual(doc.links, []);
          assert.deepEqual(doc.deliveries, []);
          assert.equal(
            (await pool.query("select nonce from decisions where doc=$1", [id]))
              .rows[0].nonce,
            null,
          );
          return { id, path };
        }
        const later = await schedule(
          new Date(Date.now() + 60000).toISOString(),
        );
        await send(later.path + "/void", {});
        const due = new Date(Date.now() + 6500);
        const { id, path } = await schedule(due.toISOString());
        await send(path + "/remind", {}, 409);
        const count = inbox.length;
        await tick();
        assert.equal(inbox.length, count);
        await new Promise((r) =>
          setTimeout(r, Math.max(0, due.getTime() - Date.now() + 100)),
        );
        await Promise.all([tick(), tick()]);
        assert.equal(inbox.length, count + 1);
        assert.equal((await send(later.path)).status, "Voided");
        const business = await send(path);
        assert.equal(business.status, "In progress");
        assert.equal(business.deliveries.length, 1);
        assert.equal(
          business.events.filter((e: { event: string }) => e.event === "Sent")
            .length,
          1,
        );
        assert.ok(
          (await pool.query("select nonce from decisions where doc=$1", [id]))
            .rows[0].nonce,
        );
      },
    );
  },
);
