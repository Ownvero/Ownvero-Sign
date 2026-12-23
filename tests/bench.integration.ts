import { test } from "node:test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { consent } from "../shared/model.js";
test(
  "production HTTP benchmark on a fresh synthetic workspace",
  { skip: !process.env.BENCHMARK_URL },
  async (t) => {
    const url = process.env.BENCHMARK_URL || "";
    assert.equal(new URL(url).pathname, "/ownvero_sign_benchmark_test");
    Object.assign(process.env, {
      DATABASE_URL: url,
      MAIL_FROM: "",
      WEBHOOK_URL: "",
      SMTP_URL: "",
      SEAL_PATH: "",
    });
    const { init, pool, sha } = await import("../server/db.js");
    process.env.ALLOW_MULTIPLE_WORKSPACES = "true";
    await init();
    const { app } = await import("../server/app.js");
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(async () => {
      server.close();
      await pool.end();
    });
    const base =
      "http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/api/";
    let cookie = "";
    async function api(path: string, body?: unknown) {
      const res = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: process.env.APP_URL || "",
          cookie: path.startsWith("recipient") ? "" : cookie,
          "content-type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 200, path);
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      if (res.headers.get("content-type")?.includes("application/pdf"))
        return sha(Buffer.from(await res.arrayBuffer()));
      return res.json();
    }
    await api("setup", {
      name: "Local bench",
      workspace: "Local",
      email: randomUUID() + "@example.org",
      password: randomUUID(),
      key: process.env.SETUP_KEY,
    });
    const parties = Array.from({ length: 8 }, (_, i) => ({
      email: "signer" + i + "@example.org",
      name: "Signer " + i,
      order: 1,
      role: "signer",
      otp: false,
    }));
    const draft = {
      title: "Services",
      body: Array.from(
        { length: 10 },
        (_, i) =>
          "## Schedule " +
          (i + 1) +
          "\n" +
          "The supplier will deliver the design and training materials to the buyer. Résumé · Άδεια · Договор.\n".repeat(
            9,
          ),
      ).join("\n---\n"),
      parties,
    };
    async function measure(
      name: string,
      n: number,
      fn: () => Promise<unknown>,
    ) {
      const samples = [];
      for (let i = 0; i < n; i++) {
        const start = performance.now();
        await fn();
        samples.push(Math.round(performance.now() - start));
      }
      console.log(name, JSON.stringify(samples), "ms");
    }
    await measure("render 10 pages", 3, () => api("preview", draft));
    for (let i = 0; i < 100; i++)
      await api("documents", {
        draft: {
          title: "Draft " + i,
          body: i % 10 === 0 ? "Renewal target" : "Other agreement",
        },
      });
    await measure("search 100 drafts", 10, async () =>
      assert.equal((await api("workspace?q=renewal")).documents.length, 10),
    );
    const baseDraft = {
      ...draft,
      body: "Individual contract",
      parties: parties.slice(0, 1),
    };
    const { id } = await api("documents", { draft: baseDraft });
    const recipients = Array.from({ length: 10 }, (_, i) => ({
      name: "Test " + i,
      email: "member" + i + "@example.org",
    }));
    const reviewed: string[] = [];
    for (const person of recipients)
      reviewed.push(
        await api("documents/" + id + "/distribution-preview", {
          revision: 1,
          person,
        }),
      );
    await measure("batch 10", 1, async () =>
      assert.equal(
        (
          await api("documents/" + id + "/batch", {
            key: randomUUID(),
            revision: 1,
            recipients,
            reviewed,
          })
        ).ids.length,
        10,
      ),
    );
    const path = "documents/" + (await api("documents", { draft })).id;
    await api(path + "/route", {
      revision: 1,
      reviewed: await api("preview", draft),
    });
    const doc = await api(path);
    await measure("8 concurrent signatures including finalisation", 1, () =>
      Promise.all(
        doc.links.map((l: { url: string; index: number }) =>
          api("recipient/act", {
            digest: doc.digest,
            mark: parties[l.index].name,
            token: l.url.split("/").at(-1),
            answers: {},
            consent,
          }),
        ),
      ),
    );
    assert.equal((await api(path)).status, "Completed");
  },
);
