# Running the checks

Use a disposable loopback environment. Tests write accounts, exercise consent and deliberately change isolated fixture rows. Never point them at a live cluster, an existing workspace or a mail service. Use a clean shell, OpenSSL and the PostgreSQL 17 command-line tools. On Linux use bubblewrap, enabled unprivileged user namespaces and util-linux. Use a supported Playwright host. From a fresh checkout, run the following first.

```sh
npm ci
npm run build
npm run typecheck
npm run lint
npm audit
npx astryx doctor --built dist/web
```

## Database fixtures

Use an isolated cluster. Set the libpq connection environment for that cluster and an equivalent base PostgreSQL URL in TEST_BASE **without** a database name or trailing slash. Keep credentials out of history. The following uses new database names. Stop if one already exists. Leave mail, seal, webhook, OAuth, identity, embed and model configuration unset in the test shell. The tests provide their own fixtures.

```sh
set -eu
: "${TEST_BASE:?Private disposable PostgreSQL base URL required}"
export APP_URL=http://127.0.0.1:4317
export SECRET="$(openssl rand -hex 32)"
export SETUP_KEY="$(openssl rand -hex 32)"
export DATABASE_URL="$TEST_BASE/ownvero_sign_test"
export MAILBOX_TEST_URL="$TEST_BASE/ownvero_sign_mail_test"
export OIDC_TEST_URL="$TEST_BASE/ownvero_sign_oidc_test"
export INTELLIGENCE_TEST_URL="$TEST_BASE/ownvero_sign_intelligence_test"
export SMTP_TEST_URL="$TEST_BASE/ownvero_sign_smtp_test"
export BENCHMARK_URL="$TEST_BASE/ownvero_sign_benchmark_test"
export V1_TEST_URL="$TEST_BASE/ownvero_sign_v1_migration_fixture"
export MIGRATION_TEST_URL="$TEST_BASE/ownvero_sign_migration_test"
for db in ownvero_sign_test ownvero_sign_mail_test ownvero_sign_oidc_test ownvero_sign_intelligence_test ownvero_sign_smtp_test ownvero_sign_benchmark_test ownvero_sign_migration_test ownvero_sign_browser_test
do
  createdb "$db"
  psql -X -v ON_ERROR_STOP=1 -d "$db" -f server/schema.sql
done
createdb ownvero_sign_v1_migration_fixture
```

Apply the [44 V1.2.0 migration files](https://github.com/Ownvero/PACTORA/tree/6a3b00286aa1dad75062e63cc7db8c1e2793c23f/db/migrations) in filename order to **ownvero_sign_v1_migration_fixture only**. Use a separate checkout of that revision and set V1_CHECKOUT to its path. This initialises an empty test schema. No customer backup is needed.

```sh
for file in "$V1_CHECKOUT"/db/migrations/*.sql
do
  psql -X -v ON_ERROR_STOP=1 -d ownvero_sign_v1_migration_fixture -f "$file"
done
npm test
npm run test:db
```

The first command suite includes database-backed identity, mailbox and model boundary tests. The second uses real HTTP, local PostgreSQL, a local SMTP server, synthetic migration data, a webhook transport fixture and a workload sample. Check the TAP totals for skipped fixtures. The isolated database names and current working directory matter. Do not reuse databases with different secrets or earlier pending jobs. The membership suite deliberately reaches the rate limit in its own HTTP process.

## Chromium, Firefox and WebKit

Install the matching browser versions using `npx playwright install --with-deps chromium firefox webkit` on a disposable machine. Use the package manager with appropriate permissions for host dependencies.

Start the compiled server against the browser database in this shell.

```sh
export ENCRYPTION_KEYS="$(openssl rand -hex 32)" EVIDENCE_SEED="$(openssl rand -hex 32)"
ALLOW_MULTIPLE_WORKSPACES=true DATABASE_URL="$TEST_BASE/ownvero_sign_browser_test" npm start
```

In another terminal set the same APP_URL and temporary SETUP_KEY, then run `npm run test:e2e -- --project chromium`. Repeat for firefox and webkit, copying output/playwright privately between projects. The same filenames are reused. The tests create synthetic workspaces. Multiple workspace setup is enabled here only to isolate browser cases. The default single-owner path is exercised separately in the bootstrap suite. The browser tests also save a synthetic evidence ZIP. Never share a ZIP created with real data. They open independent browser contexts and save screenshots in output/playwright. Review the files for secrets before sharing. Stop the server after the run.

A disposable RSA PKCS#12 configuration was also supplied to the browser server for the reported operator-sealed run. Use [the PDF checks](PDF.md) and [standalone verifier](API.md) on those outputs. The ordinary suite works without a key. Without one it cannot demonstrate an embedded operator signature.

## RC evidence

See the [RC build report](../FINAL_BUILD_REPORT.md) and [preserved test output](evidence/rc1). Use a fresh database for each suite and check every final count. Do not post evidence packages, bearer URLs, setup codes or recovery keys.

## Historical alpha.2 evidence

- [Unit, PDF and adapter TAP](evidence/unit.tap)
- [HTTP, PostgreSQL, SMTP, migration and benchmark TAP](evidence/postgres.tap)
- [Chrome results](evidence/browser.txt) and [screenshots](screenshots)
- [Backup and recovery method](OPERATIONS.md) and [archive fixture details](MIGRATION.md)

The CycloneDX build inventory is generated with `npm run sbom` after installing development dependencies. Regeneration changes its serial number and generation time. This inventory covers the local npm dependency graph, excluding operating system packages in unbuilt container images.
