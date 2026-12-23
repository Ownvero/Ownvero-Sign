import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { render, complete } from "../server/pdf.js";
import { migrate } from "../scripts/migrate.js";
const hash = (v: string | Buffer) =>
  createHash("sha256").update(v).digest("hex");
const source = process.env.V1_TEST_URL;
const target = process.env.MIGRATION_TEST_URL;

test(
  "v1.2.0 migration reconciles exact PDFs, preserves its audit chain, limits tenants and detects drift",
  { skip: !source },
  async (t) => {
    if (!source || !target) throw new Error("Set both isolated test URLs.");
    assert.equal(new URL(source).pathname, "/ownvero_sign_v1_migration_fixture");
    assert.equal(new URL(target).pathname, "/ownvero_sign_migration_test");
    const v1 = new pg.Client({ connectionString: source }),
      v2 = new pg.Client({ connectionString: target });
    await v1.connect();
    await v2.connect();
    const root = await mkdtemp(join(tmpdir(), "ownvero-sign-migrate-"));
    const foreignOrg = randomUUID(),
      sourceOrg = randomUUID(),
      org = randomUUID(),
      owner = randomUUID(),
      legacy = randomUUID(),
      person = randomUUID();
    const options = { source, target, org, sourceOrg, owner, root };
    t.after(async () => {
      await v2.query(
        "delete from legacy_files where doc in(select id from docs where org=$1)",
        [org],
      );
      await v2.query("delete from legacy_archive where org=$1", [org]);
      await v2.query("delete from docs where org=$1", [org]);
      await v2.query("delete from members where org=$1", [org]);
      await v2.query("delete from spaces where id=$1", [org]);
      await v1.query("delete from organizations where id in ($1,$2)", [
        sourceOrg,
        foreignOrg,
      ]);
      delete process.env.SEAL_PATH;
      delete process.env.SEAL_PASSWORD;
      await v1.query('delete from "user" where id=$1', [person]);
      await Promise.all([
        v1.end(),
        v2.end(),
        rm(root, { recursive: true, force: true }),
      ]);
    });
    await v2.query("insert into spaces (id,name) values($1,'Archive')", [org]);
    await v2.query(
      "insert into members (id,org,name,email,role,password) values($1,$2,'Test',$3,'owner','disabled')",
      [owner, org, `${owner}@example.org`],
    );
    await v1.query(
      "insert into organizations(id,name,slug) values($1,'Old workspace',$1)",
      [sourceOrg],
    );
    await v1.query('insert into "user"(id,name,email) values($1,$2,$3)', [
      person,
      "Test",
      `${person}@example.org`,
    ]);
    await v1.query(
      "insert into organizations(id,name,slug) values($1,'Unrelated',$1)",
      [foreignOrg],
    );
    const ssl = (...args: string[]) =>
      execFileSync("openssl", args, { cwd: root, stdio: "pipe" });
    ssl(
      "req",
      "-new",
      "-newkey",
      "rsa:2048",
      "-x509",
      "-sha256",
      "-days",
      "1",
      "-nodes",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
      "-subj",
      "/CN=Disposable archive test",
    );
    ssl(
      "pkcs12",
      "-export",
      "-inkey",
      "key.pem",
      "-in",
      "cert.pem",
      "-out",
      "test.p12",
      "-passout",
      "pass:temporary",
      "-certpbe",
      "PBE-SHA1-3DES",
      "-keypbe",
      "PBE-SHA1-3DES",
    );
    process.env.SEAL_PATH = join(root, "test.p12");
    process.env.SEAL_PASSWORD = "temporary";
    const title = "Legacy agreement";
    const prefix = `orgs/${sourceOrg}/users/${person}/envelopes/${legacy}/`;
    const { bytes } = await render({
      title,
      body: "Original\n---\nTerms",
      images: [],
      header: "",
      footer: "",
    });
    const actor = {
      actorEmail: null,
      actorType: "system",
      createdAt: 1720000000,
      envelopeId: legacy,
      event: "completed",
      id: randomUUID(),
      ipAddress: null,
      metadata: { a: 1, z: 2 },
      sequence: 1,
      userAgent: null,
    };
    const first = {
      ...actor,
      id: randomUUID(),
      event: "created",
      createdAt: 1719000000,
    };
    const initial = hash(`\n${JSON.stringify(first)}`);
    actor.sequence = 2;
    const chain = hash(`${initial}\n${JSON.stringify(actor)}`);
    const final = await complete(bytes, {
      id: legacy,
      title,
      digest: hash(bytes),
      chain,
      consent: "Agreed",
      participants: [
        {
          name: "Test",
          email: "a@example.org",
          role: "signer",
          at: "2024-07-03T09:46:40Z",
          mark: "Test",
        },
      ],
      fields: [],
    });
    await mkdir(join(root, prefix, "certificates"), { recursive: true });
    const files = [
      "original.pdf",
      "final.pdf",
      "certificates/internal.pdf",
      "certificates/recipient.pdf",
    ];
    for (const [i, name] of files.entries())
      await writeFile(
        join(root, prefix, name),
        [bytes, final.bytes, final.certificate, final.certificate][i],
      );
    await v1.query(
      `insert into envelopes(id,user_id,organization_id,title,status,source_pdf_key,source_pdf_filename,source_pdf_size_bytes,page_count,source_pdf_hash,signed_pdf_key,signed_pdf_sha256,evidence_key,evidence_sha256,recipient_evidence_sha256,completed_at,created_at,updated_at) values ($1,$2,$3,$4,'completed',$5,'agreement.pdf',$6,2,$7,$8,$9,$10,$11,$11,1720000000,1719000000,1720000000)`,
      [
        legacy,
        person,
        sourceOrg,
        title,
        prefix + files[0],
        bytes.length,
        hash(bytes),
        prefix + files[1],
        hash(final.bytes),
        prefix + files[2],
        hash(final.certificate),
      ],
    );
    await v1.query(
      "insert into envelopes (id,user_id,organization_id,title,status,source_pdf_key,source_pdf_filename,source_pdf_size_bytes,page_count,source_pdf_hash) values ($1,$2,$3,'Ignore','completed','unrelated.pdf','unrelated.pdf',9,1,$4), ($5,$2,$6,'Pending','draft','pending.pdf','pending.pdf',9,1,$4)",
      [
        randomUUID(),
        person,
        foreignOrg,
        hash("unrelated"),
        randomUUID(),
        sourceOrg,
      ],
    );
    await v1.query(
      "insert into audit_events(id,envelope_id,event,actor_type,metadata,created_at,sequence,row_hash) values ($1,$2,'created','system',$3,$4,1,$5)",
      [first.id, legacy, first.metadata, first.createdAt, initial],
    );
    await v1.query(
      "insert into audit_events(id,envelope_id,event,actor_type,metadata,created_at,sequence,row_hash,prev_hash) values ($1,$2,'completed','system',$3,$4,2,$5,$6)",
      [actor.id, legacy, actor.metadata, actor.createdAt, chain, initial],
    );
    await v1.query(
      "insert into agreement_records(envelope_id,organization_id,contract_value_cents,currency,end_date) values($1,$2,12345,$3,$4)",
      [legacy, sourceOrg, "EUR", "2029-05-29"],
    );
    await v1.query(
      "insert into signers(id,envelope_id,name,email,sign_order,status,spent_signing_token_hash) values($1,$2,'Test','a@example.org',1,'signed','old-token')",
      [randomUUID(), legacy],
    );
    await v1.query(
      "insert into envelope_pages(id,envelope_id,page_number,width_pt,height_pt) values($1,$2,1,595,842),($3,$2,2,595,842)",
      [randomUUID(), legacy, randomUUID()],
    );
    const query = async () =>
      (
        await v2.query(
          "select d.*,a.manifest from docs d join legacy_archive a on d.id=a.doc where d.org=$1",
          [org],
        )
      ).rows;
    await assert.rejects(
      migrate({ ...options, owner: randomUUID(), apply: true }),
      /owner/i,
    );
    await v1.query("update envelopes set evidence_key=$2 where id=$1", [
      legacy,
      prefix.replace(sourceOrg, foreignOrg) + files[2],
    ]);
    await assert.rejects(migrate(options), /cross-tenant/i);
    await v1.query("update envelopes set evidence_key=$2 where id=$1", [
      legacy,
      prefix + files[2],
    ]);
    await migrate(options);
    assert.equal((await query()).length, 0);
    await writeFile(join(root, prefix, files[1]), "changed");
    await assert.rejects(migrate({ ...options, apply: true }), /hash/i);
    assert.equal((await query()).length, 0);
    await writeFile(join(root, prefix, files[1]), final.bytes);
    const report = await migrate({ ...options, apply: true });
    assert.equal(report.inserted, 1);
    assert.equal(report.excluded, 1);
    assert.equal(report.events, 2);
    assert.ok(final.sealed);
    assert.equal(report.files, 4);
    assert.equal((await migrate({ ...options, apply: true })).existing, 1);
    const [record] = await query();
    assert.ok(
      record.final.equals(final.bytes) &&
        record.source.equals(bytes) &&
        record.certificate.equals(final.certificate),
    );
    assert.ok(record.hold && !record.sealed && !record.proof);
    assert.equal(record.manifest.events[1].row_hash, chain);
    for (const pdf of [record.final, record.certificate]) {
      const range = /\/ByteRange\s*\[0\s+(\d+)\s+(\d+)\s+(\d+)\]/.exec(
        pdf.toString("latin1"),
      );
      assert.ok(range);
      const [end, start, len] = range.slice(1).map(Number);
      assert.equal(start + len, pdf.length);
      const cms = Buffer.from(
        pdf.subarray(end + 1, start - 1).toString(),
        "hex",
      );
      await writeFile(join(root, "archived.der"), cms);
      const content = Buffer.concat([
        pdf.subarray(0, end),
        pdf.subarray(start),
      ]);
      await writeFile(join(root, "covered"), content);
      assert.ok(
        ssl(
          "smime",
          "-verify",
          "-binary",
          "-inform",
          "DER",
          "-in",
          "archived.der",
          "-content",
          "covered",
          "-noverify",
        ).equals(content),
      );
    }
    assert.equal(record.terms.value, "123.45");
    assert.equal(record.terms.end, "2029-05-29");
    assert.ok(!JSON.stringify(record.manifest).includes("old-token"));
    await v1.query(
      "update audit_events set metadata='{}' where envelope_id=$1",
      [legacy],
    );
    await assert.rejects(migrate(options), /chain/i);
    await v1.query("update audit_events set metadata=$1 where envelope_id=$2", [
      actor.metadata,
      legacy,
    ]);
    await v2.query("update legacy_files set bytes='changed' where doc=$1", [
      record.id,
    ]);
    await assert.rejects(migrate(options), /drift/i);
  },
);
