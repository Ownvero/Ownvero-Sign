import { test } from "node:test";
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { existsSync } from "node:fs";
test(
  "frame permission is restricted to the embedded route and configured origin",
  { skip: !existsSync("dist/web/index.html") },
  async (t) => {
    process.env.EMBED_ORIGIN = "https://customer.example.org";
    const { app } = await import("../server/app.js");
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.close();
    });
    const url =
      "http://127.0.0.1:" + (server.address() as { port: number }).port;
    const shell = await fetch(url + "/"),
      embed = await fetch(url + "/embed");
    assert.equal(embed.status, 200);
    assert.equal(await embed.text(), await shell.text());
    assert.match(
      shell.headers.get("content-security-policy") || "",
      /frame-ancestors 'none'/,
    );
    assert.match(
      embed.headers.get("content-security-policy") || "",
      /frame-ancestors https:\/\/customer.example.org;/,
    );
    assert.equal(embed.headers.get("x-frame-options"), null);
  },
);
