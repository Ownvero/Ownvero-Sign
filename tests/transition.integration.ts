import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import pg from "pg";
import { migrate } from "../scripts/migrate.js";
import { sha } from "../server/db.js";
import { render } from "../server/pdf.js";

const source = process.env.V1_TEST_URL;
const target = process.env.MIGRATION_TEST_URL;
test(
  "workspace rehearsal preserves live V1 authority, scopes staging, binds review and rejects drift",
  { skip: !source },
  async (t) => {
    if (!source || !target)
      throw new Error("Set both migration test databases");
    assert.equal(new URL(source).pathname, "/ownvero_sign_v1_migration_fixture");
    assert.equal(new URL(target).pathname, "/ownvero_sign_migration_test");
    const a = new pg.Client({ connectionString: source }),
      b = new pg.Client({ connectionString: target });
    await a.connect();
    await b.connect();
    const root = await mkdtemp(join(tmpdir(), "ownvero-sign-transition-"));
    const sourceOrg = randomUUID(),
      foreign = randomUUID(),
      org = randomUUID(),
      owner = randomUUID(),
      user = randomUUID(),
      active = randomUUID(),
      draft = randomUUID(),
      signer = randomUUID(),
      builder = randomUUID(),
      starter = randomUUID(),
      template = randomUUID();
    const options = {
      source,
      target,
      org,
      owner,
      sourceOrg,
      root,
      workspace: true,
      selection: {
        contacts: [signer],
        builders: [builder, starter],
        members: [{ source: user, target: owner }],
      },
    };
    t.after(async () => {
      for (const table of [
        "legacy_promotions",
        "legacy_inventory",
        "legacy_objects",
        "legacy_workspaces",
        "assets",
        "docs",
        "members",
      ]) {
        if (
          (await b.query("select to_regclass($1) as name", [table])).rows[0]
            .name
        )
          await b.query(`delete from ${table} where org=$1`, [org]);
      }
      await b.query("delete from spaces where id=$1", [org]);
      await a.query("delete from organizations where id in($1,$2)", [
        sourceOrg,
        foreign,
      ]);
      await a.query('delete from "user" where id=$1', [user]);
      await Promise.all([
        a.end(),
        b.end(),
        rm(root, { recursive: true, force: true }),
      ]);
    });
    await b.query("insert into spaces(id,name) values($1,'Transition')", [org]);
    await b.query(
      "insert into members(id,org,name,email,role,password) values($1,$2,'Owner',$3,'owner','disabled')",
      [owner, org, `${user}@example.org`],
    );
    await a.query(
      "insert into organizations(id,name,slug) values($1,'Source',$1),($2,'Foreign',$2)",
      [sourceOrg, foreign],
    );
    await a.query('insert into "user"(id,name,email) values($1,$2,$3)', [
      user,
      "Original",
      `${user}@example.org`,
    ]);
    await a.query(
      "insert into organization_memberships(organization_id,user_id,role) values($1,$2,'owner')",
      [sourceOrg, user],
    );
    const { bytes } = await render({
      title: "Draft",
      body: "One page",
      images: [],
      header: "",
      footer: "",
    });
    const dir = (id: string) =>
      "orgs/" +
      sourceOrg +
      "/users/" +
      user +
      "/" +
      (id === template ? "templates" : "envelopes") +
      "/" +
      id;
    for (const id of [active, draft, template]) {
      const prefix = dir(id);
      await mkdir(join(root, prefix), { recursive: true });
      const key = `${prefix}/original.pdf`;
      await writeFile(join(root, key), bytes);
      if (id === template) {
        await a.query(
          `insert into templates(id,organization_id,user_id,name,source_pdf_key,source_pdf_filename,source_pdf_size_bytes,page_count,roles,fields) values($1,$2,$3,'Starter',$4,'x.pdf',$5,1,'[{"id":"r","name":"Client"}]','[]')`,
          [id, sourceOrg, user, key, bytes.length],
        );
      } else {
        await a.query(
          "insert into envelopes(id,organization_id,user_id,title,status,source_pdf_key,source_pdf_filename,source_pdf_size_bytes,source_pdf_hash,page_count) values($1,$2,$3,'Proposal',$4,$5,'x.pdf',$6,$7,1)",
          [
            id,
            sourceOrg,
            user,
            id === active ? "sent" : "draft",
            key,
            bytes.length,
            sha(bytes),
          ],
        );
        await a.query(
          "insert into envelope_pages(id,envelope_id,page_number,width_pt,height_pt) values($1,$2,1,595,842)",
          [randomUUID(), id],
        );
      }
    }
    await a.query(
      "insert into signers(id,envelope_id,name,email,sign_order,status,signing_token_hash,access_code_hash) values($1,$2,'Customer','customer@example.org',1,'notified','retained-authority','hidden-hash')",
      [signer, active],
    );
    await a.query(
      "insert into recipient_download_tokens(token_hash,envelope_id,signer_id,file_type,expires_at) values($1,$2,$3,'signed',4102444800)",
      ["7".repeat(64), active, signer],
    );
    await a.query(
      "insert into email_accounts(id,organization_id,scope,provider,preset_id,email_address,encrypted_credentials,created_at,updated_at) values($1,$2,'organization','gmail','gmail','mail@example.org','private-oauth',1,1),($3,$4,'organization','smtp','smtp','foreign@example.org','other-private',1,1)",
      [randomUUID(), sourceOrg, randomUUID(), foreign],
    );
    await a.query(
      "insert into builder_documents(id,organization_id,user_id,title,content) values($1,$2,$3,'Terms',$4)",
      [
        builder,
        sourceOrg,
        user,
        {
          version: 1,
          roles: [{ id: "r", name: "Recipient" }],
          variables: [{ key: "client", value: "Juniper" }],
          blocks: [{ id: "p", type: "paragraph", text: "Dear {{client}}" }],
        },
      ],
    );
    await a.query(
      "insert into builder_documents(id,organization_id,user_id,title,content,is_template) select $1,organization_id,user_id,'Reusable',content,true from builder_documents where id=$2",
      [starter, builder],
    );
    await assert.rejects(
      migrate({
        ...options,
        selection: { members: [{ source: user, target: randomUUID() }] },
      }),
      /mapping/,
    );
    await assert.rejects(
      migrate({ ...options, selection: { contacts: [randomUUID()] } }),
      /foreign/,
    );
    const preview = await migrate(options);
    assert.ok(preview.workspace, "workspace snapshot missing");
    assert.equal(preview.workspace.counts.email_accounts, 1);
    assert.equal(preview.workspace.counts.recipient_download_tokens, 1);
    assert.equal(preview.workspace.counts.users, 1);
    assert.equal(preview.workspace.counts.templates, 1);
    assert.equal(preview.workspace.selected.length, 4);
    assert.equal(preview.workspace.objects, 3);
    assert.equal(preview.workspace.active, 1);
    assert.equal(preview.workspace.cutover, "blocked");
    const reviewed = preview.workspace.digest;
    const applied = { ...options, apply: true, reviewed };
    const live = async () =>
      (await b.query("select * from docs where org=$1", [org])).rows;
    assert.equal((await live()).length, 0);
    await assert.rejects(migrate({ ...options, apply: true }), /review/i);
    await assert.rejects(
      migrate({ ...applied, selection: { contacts: [], builders: [] } }),
      /review/i,
    );
    await a.query(
      "update signers set signing_token_hash='rotated' where id=$1",
      [signer],
    );
    await assert.rejects(migrate(applied), /review/i);
    await a.query(
      "update signers set signing_token_hash='retained-authority' where id=$1",
      [signer],
    );
    const file = join(root, dir(template), "original.pdf");
    await rm(file);
    await symlink(join(root, dir(active), "original.pdf"), file);
    await assert.rejects(migrate(applied), /symlink/i);
    await rm(file);
    await writeFile(file, Buffer.alloc(bytes.length));
    await assert.rejects(migrate(applied), /review/i);
    await writeFile(file, bytes);
    assert.equal((await live()).length, 0);
    const concurrent = await Promise.all([migrate(applied), migrate(applied)]);
    for (const copy of concurrent)
      assert.equal(copy.workspace?.digest, reviewed);
    assert.equal(
      (
        await b.query(
          "select count(*)::int as n from assets where org=$1 and kind='template'",
          [org],
        )
      ).rows[0].n,
      1,
    );
    const documents = await live();
    assert.equal(documents.length, 1);
    assert.equal(documents[0].status, "Draft");
    assert.deepEqual(documents[0].draft.parties, []);
    assert.equal(documents[0].draft.body, "Dear {{client}}");
    assert.equal(
      (
        await b.query(
          "select data from assets where org=$1 and kind='contact'",
          [org],
        )
      ).rows[0].data,
      "customer@example.org",
    );
    assert.equal(
      (await b.query("select count(*)::int n from members where org=$1", [org]))
        .rows[0].n,
      1,
    );
    const objects = await b.query(
      "select bytes from legacy_objects where org=$1",
      [org],
    );
    assert.equal(objects.rows.length, 3);
    for (const row of objects.rows) assert.ok(row.bytes.equals(bytes));
    const inventory = await b.query(
      "select payload from legacy_inventory where org=$1",
      [org],
    );
    assert.doesNotMatch(
      JSON.stringify(inventory.rows),
      /private-oauth|retained-authority|hidden-hash|77777777777777777777|foreign@example/,
    );
    assert.equal(
      (
        await a.query("select signing_token_hash from signers where id=$1", [
          signer,
        ])
      ).rows[0].signing_token_hash,
      "retained-authority",
    );
    await b.query(
      "update legacy_inventory set payload='{}' where org=$1 and kind='users'",
      [org],
    );
    await assert.rejects(migrate(applied), /drift/i);
  },
);
