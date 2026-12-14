import { test } from "node:test";
import { strict as assert } from "node:assert";
import { browser, register, url } from "./http.js";
import { pool } from "../server/db.js";

test("bounded catalogue keeps microsecond ties and binds search cursors to a tenant and filter", async () => {
  const first = await register(),
    second = await register();
  const draft = {
    title: "North Mill",
    body: "Equipment lease and maintenance",
  };
  await second("documents", { draft });
  const ids: string[] = [];
  for (let i = 0; i < 5; i++)
    ids.push(
      (
        await first("documents", {
          draft: { ...draft, title: draft.title + " " + i },
        })
      ).id,
    );
  await first("documents", { draft: { title: "Unrelated", body: "Other" } });
  await pool.query(
    "update docs set updated='2026-04-01T12:01:00.123456Z' where id=any($1)",
    [ids],
  );
  const path = "v1/documents?q=lease%20north&status=Draft&limit=2";
  await browser()(path, undefined, 401);
  const page = await first(path);
  assert.equal(page.documents.length, 2);
  assert(!("draft" in page.documents[0]) && !("links" in page.documents[0]));
  const next = path + "&cursor=" + page.nextCursor;
  await second(next, undefined, 400);
  await first(next.replace("lease", "other"), undefined, 400);
  await first(next.replace("Draft", "Completed"), undefined, 400);
  await first(next + "X", undefined, 400);
  await first(path.replace("limit=2", "limit=101"), undefined, 400);
  const middle = await first(next);
  const last = await first(path + "&cursor=" + middle.nextCursor);
  assert.equal(last.nextCursor, null);
  assert.deepEqual(
    [...page.documents, ...middle.documents, ...last.documents].map(
      (d) => d.id,
    ),
    ids.sort().reverse(),
  );
  const { key } = await first("settings/key", { scope: "read" });
  const get = () =>
    fetch(url + "/api/" + path, {
      headers: { authorization: "Bearer " + key },
    });
  const viaService = await get();
  assert.equal(viaService.status, 200);
  assert.deepEqual(await viaService.json(), page);
  await first("settings/revoke-keys", {});
  assert.equal((await get()).status, 401);
});
