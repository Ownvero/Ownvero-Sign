# Ownvero Sign V2 performance

14 December 2026 · Local engineering measurements · Synthetic data only

**Use the paged catalogue for large integrations.** At one million agreement drafts, the 95th percentile for a unique reference lookup was 11.08 ms. A single search through the existing workspace endpoint took 27.8 seconds. The workspace endpoint also searches substrings and metadata and prepares other dashboard records. Its unfiltered response can include the entire workspace. R11 remains open for large interactive deployments.

## Stored agreement search

The [catalogue](server/catalogue.ts), [HTTP regression](tests/catalogue.integration.ts) and [sizing script](scripts/scale.ts) tested at `507a84da3ae8b9c25997a1e19f446e2776f662f7` are byte-identical to the files integrated in [bc0b121](https://github.com/kierantrestain/Ownvero-Sign/commit/bc0b1212575c79a8fb1669473bee403476e8dcfe). The measurements cover these files in the specialist checkout. The integrated application has additional changes.

Each cell below shows **p50 / p95 in milliseconds** across 20 sequential, authenticated, loopback HTTP reads. Timing includes reading and decoding JSON. The percentiles use nearest ranks 10 and 19. The unique reference varied across the corpus. The common query used `q=inspection&status=Draft`. The page read followed the first cursor without a term filter. Each page holds at most 50 summaries under the default limit.

| Drafts | Unique reference | Common term | Second page | Largest response in these samples |
|---:|---:|---:|---:|---:|
| 10,000 | 6.67 / 26.65 | 21.53 / 80.52 | 7.08 / 11.03 | 16,919 bytes |
| 100,000 | 8.29 / 12.42 | 16.45 / 29.20 | 5.52 / 8.99 | 16,969 bytes |
| 1,000,000 | 7.96 / 11.08 | 13.73 / 32.42 | 6.91 / 10.17 | 17,019 bytes |

The four-client exercise ran five groups of four distinct reference lookups. The workspace comparison used one full reference chosen to avoid accidental substring matches. Neither is a sustained throughput test.

| Drafts | 20 requests at concurrency four | Workspace lookup | Documents including indexes | Indexes alone |
|---:|---:|---:|---:|---:|
| 10,000 | 128 ms | 247 ms | 16.91 MiB | 5.71 MiB |
| 100,000 | 228 ms | 4,077 ms | 136.95 MiB | 25.27 MiB |
| 1,000,000 | 114 ms | 27,816 ms | 1,333.06 MiB | 216.65 MiB |

PostgreSQL inserted the first 10,000 fixture rows in 1,553 ms and the next 90,000 in 9,455 ms in batches of 5,000. The million-row read run reused the existing isolated fixture, so there is no measured bulk write rate at that size. These SQL loads bypass drafting, rendering, mail and evidence creation. The million-row document table and indexes occupied 1,397,817,344 bytes. Provision separately for original uploads, frozen and final PDFs, revisions, certificates, events, attachments, temporary files, WAL and backups.

## Method and limitations

- Debian x86-64, Node 24.22.3, PostgreSQL 17.12, 128 MiB shared buffers, fsync enabled, 256 MiB max_wal_size and no parallel query workers. Other builds and tests shared a four-CPU, 16 GiB host. Cache and contention varied, so differences between sample sizes have limited significance.
- Each document belongs to one synthetic workplace and contains a short maintenance agreement, distinct reference, one recipient, a value, counterparty and dates. The rows use Draft status. No fabricated signatures, completions or payments enter the fixture. A production portfolio needs separate tests with heterogeneous documents, multiple tenants, large files and mixed editing, signing and delivery traffic.
- The first date-ordered search plan could walk the workspace index looking for a rare token. The diagnostic run was interrupted. The new query first checks up to 256 candidate IDs without sorting. With fewer matches it sorts that complete set. On reaching 256 it orders the full filtered query before selecting the page. PostgreSQL used the existing GIN index for the selective lookup in plan inspection. The HTTP regression checks both paths, equal timestamps, changed filters, workspace boundaries and key revocation.
- A first workspace comparison on the reused fixture failed with PostgreSQL 42703 because it predated the recurring task columns. Applying the matching schema with the ordinary initialiser and rerunning the full million-row sample produced the recorded result. No failed requests are included in the timing tables. All disposable clusters were stopped and removed after measurement.

## Repeat locally

Use a private disposable PostgreSQL 17 cluster, with no provider configuration or real users. Set SCALE_DATABASE_URL privately to a PostgreSQL connection URL using the postgresql scheme, host 127.0.0.1 and an empty database named ownvero_sign_scale_test. Reserve space for the database, WAL and maintenance overhead. Run from a trusted checkout after npm ci.

```sh
node --import tsx scripts/scale.ts 1000000
```

The command emits JSON lines for the environment and each level. For a smaller run, replace 1000000 with 10000 or 100000. To repeat only the final sample against the same isolated fixture and matching application schema, append `--resample`. The script checks the synthetic owner and workspace, uses a temporary read key and leaves the data for inspection. Keep the fixture separate from the application and never expose it to users.

## Integrated workload on 14 December

Application [b312ac1](https://github.com/kierantrestain/Ownvero-Sign/commit/b312ac1a1ddf5cfc61f2624baf0fb98f4d07051e) ran on a shared Linux AMD64 host with Node 24.22.3 and PostgreSQL 17.12. Browser and build work competed for the same resources. The catalogue query code was retained. The status filter now also accepts Scheduled, and the command palette uses the paged endpoint. The earlier million-row benchmark did not exercise the final UI.

| Operation in the [HTTP fixture](tests/bench.integration.ts) | Elapsed milliseconds |
|---|---|
| Render ten pages, three requests | 1,594 / 2,587 / 2,091 |
| Search 100 drafts, ten requests | 67 / 20 / 45 / 41 / 9 / 11 / 21 / 11 / 36 / 38 |
| Create a batch of ten | 8,639 |
| Eight concurrent participant signatures including finalisation | 3,222 |

The [worker probe](docs/evidence/rc1/worker.mjs) created twenty due obligations in the disposable benchmark workspace. A single worker tick swept tasks, attempted delivery to a loopback SMTP server and cleared the twenty payloads after successful acceptance in [3,571 ms](docs/evidence/rc1/worker.json), or 5.6 messages per second for that burst. This sample used the first integrated fixture and the same worker code. Run the probe once with `node docs/evidence/rc1/worker.mjs` after the database suite using the same isolated environment. Tick cadence, provider throttling, attachment costs and retries can substantially reduce sustained throughput. SMTP acceptance provides no delivery confirmation.

The initial client JavaScript file measured 777.21 kB, 247.57 kB compressed by the bundler. The PDF viewer chunk was 450.84 kB and the separate PDF worker was about 1.27 MB. Further splitting and real-device interaction measurements remain open.

## Guided preparation and restore

The browser timer starts immediately before opening **Guide me through it**. It includes scripted entry of signer, organisation, payment terms, project and fee, a screenshot, opening the draft, checking the review and recipient, locking the PDF and observing the manual signing link. The timer excludes setup, recipient delivery and human reading or decision time.

| Run | Elapsed |
|---|---:|
| [Chromium](docs/evidence/rc1/chromium.txt) | 5.356 s |
| [Firefox](docs/evidence/rc1/firefox.txt) | 20.308 s |
| [WebKit](docs/evidence/rc1/webkit.txt) | 17.904 s |
| [Chromium against Compose](docs/evidence/rc1/compose.txt) | 6.994 s |

Each is a single automation observation under changing host load. They cannot establish that ordinary users meet the two-minute target.

An [encrypted backup](docs/evidence/rc1/restore.txt) of the Firefox fixture took 3.725 s. Its archive occupied 10,550,055 bytes as measured by GNU du -sb. Restore and table reconciliation took 3.644 s on the same host. The fixture held 37 tables and 16 documents, including four completed agreements. The independent application pass then verified 71 events, two originals, five decisions and four evidence packages. A [second recovery](docs/evidence/rc1/rollback.txt) excluded a post-snapshot schema marker. These checks establish no production recovery time or recovery point objective.
