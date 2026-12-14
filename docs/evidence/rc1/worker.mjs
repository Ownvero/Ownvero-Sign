// Run once immediately after the integration suite on its isolated fixture.
import { SMTPServer } from "smtp-server";
import { once } from "node:events";
import assert from "node:assert/strict";
const target = new URL(process.env.BENCHMARK_URL);
assert.equal(target.hostname, "127.0.0.1");
assert.equal(target.pathname, "/pactora_benchmark_test");
let accepted = 0;
const local = new SMTPServer({
  disabledCommands: ["AUTH", "STARTTLS"],
  onData(input, _session, done) {
    input.on("end", () => {
      accepted += 1;
      done();
    });
    input.resume();
  },
});
local.listen(0, "127.0.0.1");
await once(local.server, "listening");
Object.assign(process.env, {
  DATABASE_URL: String(target),
  SMTP_URL: "smtp://127.0.0.1:" + local.server.address().port,
  MAIL_FROM: "operations@example.org",
  WEBHOOK_URL: "",
  SEAL_PATH: "",
});
const { pool } = await import("../../../dist/server/db.js");
try {
  const { tick } = await import("../../../dist/server/jobs.js");
  const { rows } =
    await pool.query(`select d.id, m.email from docs d join members m on m.id=d.owner and m.org=d.org
   where d.status='Completed' and m.name='Local bench' and m.email like '%@example.org'
   and not exists(select 1 from jobs) and not exists(select 1 from mailboxes)`);
  assert.equal(rows.length, 1);
  await pool.query(
    `insert into tasks(doc,title,due,assigned) select $1,'Test due '||n,current_date,$2 from generate_series(1,20) n`,
    [rows[0].id, rows[0].email],
  );
  const start = performance.now();
  await tick();
  const ms = Math.round(performance.now() - start);
  const result = await pool.query(
    "select id from jobs where state='Delivered' and kind='Obligation due' and payload is null",
  );
  assert.equal(result.rowCount, 20);
  assert.equal(accepted, 20);
  console.log(
    JSON.stringify({
      accepted,
      ms,
      perSecond: Math.round((accepted * 100000) / ms) / 100,
    }),
  );
} finally {
  local.close();
  await pool.end();
}
