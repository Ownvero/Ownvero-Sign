// Synthetic sizing exercise. This deliberately omits signatures, PDFs and
// historical versions. Never use an actual business database for load tests.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { draftSchema, emptyTerms } from "../shared/model.js";

const size = Number(process.argv[2] ?? 10000);
const repeat = process.argv[3] === "--resample";
const levels = [10000, 100000, 1000000];
assert(levels.includes(size), "Choose 10000, 100000 or 1000000");
const target = new URL(process.env.SCALE_DATABASE_URL || "");
assert(
  target.protocol === "postgresql:" &&
    target.hostname === "127.0.0.1" &&
    target.pathname === "/ownvero_sign_scale_test" &&
    !target.search &&
    !target.hash,
  "Use a new private loopback ownvero_sign_scale_test database",
);
Object.assign(process.env, {
  DATABASE_URL: target.href,
  SECRET: randomBytes(32).toString("hex"),
  APP_URL: "http://127.0.0.1:4317",
  ENCRYPTION_KEYS: "",
  EVIDENCE_SEED: "",
  EVIDENCE_PREVIOUS: "",
  SMTP_URL: "",
  MAIL_FROM: "",
  WEBHOOK_URL: "",
  SEAL_PATH: "",
  INTELLIGENCE_URL: "",
  SHARED_LIMITS: "true",
});
const { pool, init, sha, random } = await import("../server/db.js");
const { app } = await import("../server/app.js");
const draft = draftSchema.parse({
  title: "Maintenance agreement",
  body: "The supplier will maintain all installed heating equipment. Inspection reports are due quarterly. Fees are due within thirty days of invoice. Either party may terminate on sixty days written notice.",
  terms: {
    ...emptyTerms,
    kind: "Services",
    currency: "GBP",
    notice: 60,
    effective: "2027-03-10",
    end: "2028-03-10",
  },
  parties: [
    {
      name: "Alex Smith",
      email: "alex@example.org",
      otp: false,
      order: 1,
      role: "signer",
    },
  ],
});
const key = random();
const service = app.listen(0, "127.0.0.1");
await once(service, "listening");
const addr = service.address();
assert(addr && typeof addr !== "string");
const base = "http://127.0.0.1:" + addr.port + "/api/";
const measure = () => Math.round(performance.now() * 100) / 100;
async function read(route: string) {
  const start = measure();
  const response = await fetch(base + route, {
    headers: { authorization: "Bearer " + key },
    signal: AbortSignal.timeout(36000),
  });
  const data = await response.text();
  if (!response.ok) throw Error("HTTP " + response.status);
  const { documents, nextCursor } = JSON.parse(data);
  return {
    documents,
    nextCursor,
    ms: measure() - start,
    bytes: Buffer.byteLength(data),
  };
}
async function sample(route: (n: number) => string, length: number) {
  const requests = [];
  for (let i = 0; i < 20; i++) {
    const { documents, ms, bytes } = await read("v1/documents" + route(i));
    assert.equal(documents.length, length);
    requests.push({ ms: Math.round(ms * 100) / 100, bytes });
  }
  const times = requests.map((r) => r.ms).sort((a, b) => a - b);
  return {
    samples: requests.length,
    p50ms: times[9],
    p95ms: times[18],
    maxMs: times[19],
    maxBytes: Math.max(...requests.map((r) => r.bytes)),
  };
}
async function run() {
  if (!repeat)
    assert.equal(
      (
        await pool.query(
          `select 1 from pg_catalog.pg_tables where schemaname='public' limit 1`,
        )
      ).rowCount,
      0,
      "Target must be empty",
    );
  if (!repeat) await init();
  const env = (
    await pool.query(`select current_setting('server_version') as postgres,current_setting('shared_buffers') as buffers,
  current_setting('fsync') as fsync,current_setting('max_parallel_workers_per_gather') as parallel,current_setting('max_wal_size') as wal`)
  ).rows[0];
  console.log(JSON.stringify({ env, node: process.version }));
  const owner = repeat
    ? (
        await pool.query(`select m.id,m.org from members m join spaces s on s.id=m.org
     where m.email='bench@example.org' and m.password='unused' and s.name='Heating maintenance test fixture'
     and (select count(*) from spaces)=1 and (select count(*) from members)=1
     and not exists(select 1 from docs where status<>'Draft' or source is not null or final is not null)`)
      ).rows[0]
    : (
        await pool.query(`with sp as (insert into spaces(name) values('Heating maintenance test fixture') returning id)
  insert into members(org,name,email,password,role) select id,'Alex Smith','bench@example.org','unused','owner' from sp returning id,org`)
      ).rows[0];
  assert(owner, "Re-sampling requires the isolated sizing fixture");
  const { id, org } = owner;
  await pool.query(
    "insert into api_keys(hashed,member,scope) values($1,$2,'read')",
    [sha(key), id],
  );
  try {
    let loaded = repeat ? size : 0;
    for (const n of repeat ? [size] : levels.filter((s) => s <= size)) {
      const added = n - loaded;
      const start = measure();
      while (loaded < n) {
        const end = loaded + 5000;
        await pool.query(
          `insert into docs(org,owner,created,updated,draft,terms)
          select $1,$2,stamp,stamp,$3::jsonb || jsonb_build_object('title','Maintenance agreement ref'||i, 'terms',terms),terms
          from (
            select i,timestamptz '2026-01-01 00:00Z'+i*interval '1 second' as stamp,
            $4::jsonb||jsonb_build_object('counterparty','Branch '||(i%1000),'value',((i%9000)+100)::text) as terms
            from generate_series($5::int,$6::int) i
          ) synthetic`,
          [org, id, draft, draft.terms, loaded + 1, end],
        );
        loaded = end;
      }
      const insertMs = repeat ? 0 : Math.round(measure() - start);
      await pool.query("analyze docs");
      const storage = (
        await pool.query(`select count(*)::int as count,pg_total_relation_size('docs')::bigint as bytes,
          pg_indexes_size('docs')::bigint as indexes, pg_database_size(current_database()) as database from docs`)
      ).rows[0];
      assert.equal(storage.count, n);
      assert(
        Number(storage.database) < 3_000_000_000,
        "Stop at 3 GB database size",
      );
      const first = await read("v1/documents");
      assert.equal(first.documents.length, 50);
      assert(first.nextCursor);
      const second = await read("v1/documents?cursor=" + first.nextCursor);
      assert.equal(
        second.documents[0].title,
        "Maintenance agreement ref" + (n - 50),
      );
      const unique = await sample(
        (i) => "?q=ref" + (1 + Math.floor((n * i) / 20)),
        1,
      );
      const frequent = await sample(() => "?q=inspection&status=Draft", 50);
      const pages = await sample(() => "?cursor=" + first.nextCursor, 50);
      const mixedStart = measure();
      for (let group = 0; group < 5; group++) {
        const concurrent = await Promise.all(
          Array.from({ length: 4 }, (_, i) =>
            read("v1/documents?q=ref" + (1 + group * 4 + i)),
          ),
        );
        assert(concurrent.every((r) => r.documents.length === 1));
      }
      const mixedMs = measure() - mixedStart;
      const oldStart = measure();
      let legacy: { ms: number; bytes?: number; failed?: string };
      try {
        const response = await read("workspace?q=ref" + (n - 1));
        assert.equal(response.documents.length, 1);
        legacy = { ms: Math.round(response.ms), bytes: response.bytes };
      } catch (error) {
        legacy = {
          ms: Math.round(measure() - oldStart),
          failed:
            error instanceof Error ? error.message.slice(0, 80) : "request",
        };
      }
      console.log(
        JSON.stringify({
          storage,
          added,
          insertMs,
          perSecond: repeat ? null : Math.round((1000 * added) / insertMs),
          unique,
          frequent,
          pages,
          concurrent: { requests: 20, parallel: 4, ms: Math.round(mixedMs) },
          legacy,
        }),
      );
    }
  } finally {
    await pool.query("delete from api_keys where hashed=$1", [sha(key)]);
  }
}
try {
  await run();
} finally {
  service.close();
  await pool.end();
}
