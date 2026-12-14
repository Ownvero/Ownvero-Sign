import { pathToFileURL } from "node:url";
import {
  decisions,
  decrypt,
  encrypt,
  one,
  pool,
  rows,
  sha,
  tx,
  type Doc,
} from "../server/db.js";
import { audit, verifyDecisions, verifyFiles } from "../server/evidence.js";
import { applicationKeys, fingerprint } from "../server/keys.js";
import { type Original, authenticate } from "../server/originals.js";
import { verifyPackage } from "./verify.js";

const protectedColumns = [
  ["members", "id", "mfa"],
  ["members", "id", "pending"],
  ["checkouts", "doc", "link"],
  ["mailboxes", "org", "credentials"],
  ["mailbox_states", "hashed", "verifier"],
  ["oidc_states", "hashed", "verifier"],
  ["jobs", "id", "payload"],
] as const;

// Never initialise schema, dispatch messages, change decisions or resign
// evidence on a restored database. Re-encryption requires explicit opt-in.
export async function reconcile(target?: string) {
  const { encryption } = applicationKeys();
  const active = encryption[0]
    ? "gcm2." + fingerprint(encryption[0]) + "."
    : "";
  const rotate = target !== undefined;
  if (
    !process.env.DATABASE_URL ||
    (rotate && (!active || !target || /^(postgres|template[01])$/.test(target)))
  )
    throw Error("Check database and key configuration");
  return tx(async (db) => {
    await db.query(
      "set transaction isolation level repeatable read" +
        (rotate ? "" : " read only"),
    );
    if (rotate) {
      if (!(await one(db, "select 1 where current_database()=$1", [target])))
        throw Error("Database mismatch");
      await db.query(
        "lock table members,mailboxes,mailbox_states,oidc_states,jobs,checkouts in share row exclusive mode nowait",
      );
      // The delivery MAC commits to existing ciphertext and recipient authority.
      if (await one(db, "select 1 from jobs where payload is not null limit 1"))
        throw Error("Drain and reconcile encrypted deliveries first");
    }
    const totals = {
      documents: 0,
      originals: 0,
      events: 0,
      decisions: 0,
      packages: 0,
      legacy: 0,
      credentials: 0,
      queuedPayloads: 0,
      rewrapped: 0,
    };
    for (const [table, pk, column] of protectedColumns) {
      await db.query(
        `declare protected_values no scroll cursor for select ${pk} as pk,${column} as val from ${table} where ${column} is not null`,
      );
      for (;;) {
        const batch = await rows(db, "fetch forward 100 from protected_values");
        if (!batch.length) break;
        for (const { pk: recordID, val } of batch) {
          const text = decrypt(val);
          if (table === "jobs") totals.queuedPayloads++;
          else totals.credentials++;
          if (rotate && !val.startsWith(active)) {
            const replacement = encrypt(text);
            if (decrypt(replacement) !== text)
              throw Error("Re-encryption failed");
            const update = await db.query(
              `update ${table} set ${column}=$1 where ${pk}=$2 and ${column}=$3`,
              [replacement, recordID, val],
            );
            if (update.rowCount !== 1)
              throw Error("Unexpected concurrent update");
            totals.rewrapped++;
          }
        }
      }
      await db.query("close protected_values");
    }
    // Keep at most one envelope and its evidence in memory.
    await db.query(
      "declare agreements no scroll cursor for select * from docs order by id",
    );
    for (;;) {
      const d = await one<Doc>(db, "fetch next from agreements");
      if (!d) break;
      totals.documents++;
      verifyFiles(d);
      const events = await audit(db, d.id);
      totals.events += events.length;
      const all = await decisions(db, d.id);
      if (d.commitment) {
        if (!d.source || !events.length) throw Error("Missing frozen record");
        await verifyDecisions(db, d, all);
        totals.decisions += all.filter((r) => r.at).length;
      } else if (all.length || d.proof) throw Error("Unbound authority");
      if ((d.status === "Completed") !== Boolean(d.final))
        throw Error("Inconsistent completion");
      if (d.proof) {
        const { events: n, chain } = verifyPackage(d.proof, d.proof.publicKey, {
          source: d.source,
          final: d.final,
          certificate: d.certificate,
        });
        if (events[n - 1]?.hash !== chain || all.some((r) => !r.at))
          throw Error("Completion history changed");
        totals.packages++;
      } else if (d.final) {
        const legacy = await one(
          db,
          "select manifest->'envelope'->>'evidence_sha256' as evidence from legacy_archive where doc=$1 and org=$2",
          [d.id, d.org],
        );
        if (!legacy || !d.source || sha(d.certificate) !== legacy.evidence)
          throw Error("Legacy archive mismatch");
        totals.legacy++;
      }
    }
    await db.query("close agreements");
    await db.query(
      "declare source_files no scroll cursor for select * from originals",
    );
    for (;;) {
      const original = await one<
        Original & { doc: string; bytes: Buffer; authority: string }
      >(db, "fetch next from source_files");
      if (!original) break;
      authenticate(original.doc, original);
      totals.originals++;
    }
    await db.query("close source_files");
    if (
      await one(
        db,
        "select 1 from legacy_files where encode(sha256(bytes),'hex') is distinct from sha limit 1",
      )
    )
      throw Error("Legacy file mismatch");
    return totals;
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== "--rewrap"))
      throw Error();
    console.log(JSON.stringify(await reconcile(args[1])));
  } catch {
    console.error(
      "Reconciliation failed. Keep the installation offline. Check credentials, keys, records and pending deliveries against docs/KEYS.md.",
    );
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
