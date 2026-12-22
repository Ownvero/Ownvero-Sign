# Import, evidence and decoder isolation

## Using original files

**Write → Import** accepts PDF, DOCX, PNG and JPEG. Authorised owners and editors send PDF and Word files to their Ownvero Sign installation. Each successful PDF or DOCX import retains the exact original in PostgreSQL against the current draft and revision. Editors can expand **Original files** before or after sending, compare SHA-256 and download the bytes. Scanning a file in an isolated environment before opening it is important. Active content and malware can survive in these originals. Only open trusted files.

The ordinary send freezes a newly composed PDF. Visual PDF pages keep their source viewport dimensions in points and use JPEG images. The editable PDF text option imports extracted text, discarding layout. Check reading order and spelling. Scans need an actual text layer for this option. Word imports paragraph text and can omit layout, headers, footnotes, images and other features. Review every page, field and price in the preview before sending.

Ownvero Sign preserves originals without producing new signing pages when PDF.js detects signatures, forms, annotations, JavaScript actions or embedded files, or when Word import detects signature parts, macros, embedded objects, tracked edits, comments, field codes or certain unsupported constructs. The importer flags these cases as **Original only**. Detection is conservative and incomplete. A visual mark inside page content can resemble a signature. Never rely on automatic detection, convert signed legal records to start a new signing process or treat a new rendition as an existing signed document. Keep the independent original and its verification material. Use the separate migration procedure for legacy evidence.

Uploads and draft edits are separate transactions. If a later file fails, editing conflicts or the user undoes a change, previously accepted originals stay with the document. A duplicate upload to the same document reuses the original. A new document, copied template or linked renewal does not inherit original-file access. Erasing the parent document through retention cascades to its originals. Backups need separate retention and access policies.

## Deployment

**Docker Compose** starts an isolated parser container using the application image, a non-root identity, a read-only root, no Linux capabilities, no external network interfaces and no application credentials. API and parser share a dedicated Unix socket volume, mounted read-only by the API. Keep that volume private. Compose requests a 1 GiB aggregate memory limit, two CPU cores and a 128-process limit. These require delegated cgroup controllers. The rootless rehearsal did not enforce these three aggregate limits. Verify those limits are effective with the deployed container runtime. The service refuses startup with configured database or installation secrets or a non-loopback network interface. Restore the parser separately from customer data and never add network access to debug an import failure.

**Native Linux** expects Debian-compatible glibc paths, x86-64 or arm64, /usr/bin/prlimit from util-linux and /usr/bin/bwrap with unprivileged user namespaces and --disable-userns support. Install the bubblewrap and util-linux distribution packages. The application creates a new user, PID, mount and network namespace for each worker. It mounts read-only runtime libraries, Node, package metadata, a single worker entry point and a format-specific dependency set. There is no host root, home, proc or workspace mount. Test the namespace probe on the target. Unsupported configurations reject parsing. Use Compose if the host forbids user namespaces. Leave host security settings in place.

**Local Mac and Windows** retain a limited evaluation path only for loopback hosts and origins. They run disposable workers with Node permissions, heap limits, timeouts and input checks. They lack the Linux kernel boundary and should only handle trusted synthetic files. Optional hosted functions without these isolation primitives cannot process imports or image marks. No parser failure silently switches to in-process parsing.

## Processing and ceilings

Each worker reads bounded bytes over stdin. It receives only resource tuning variables. It excludes application credentials, preload flags and integration settings. The API checks container framing, image dimensions and worker output. [Sharp](https://sharp.pixelplumbing.com/api-utility/#block) accepts single-frame PNG and JPEG buffers only, applies orientation, rejects blank signature images, resizes without enlarging and strips metadata from its rendition. PDF.js uses packaged fonts and character maps. Word extraction reads only the main XML part using fflate and a namespace-aware saxes parser. Document types, duplicate parts and oversized XML are rejected. External references are never requested.

| Limit | Boundary |
|---|---|
| Queue | Two active workers and eight pending for up to five seconds per queue. Separate import and image queues share the Compose service limit. |
| Per worker | Six CPU seconds on native Linux, eight seconds elapsed everywhere, 128 open descriptors and zero core and regular file output on Linux, 28 MiB pipe buffer. Sharp has a five-second processing timeout. |
| Linux virtual address space | 768 MiB for native compiled image and Word workers. 1.5 GiB for native PDF and source TypeScript workers because Node requires WebAssembly virtual reservations. The Compose parser and children have a 3 GiB virtual address ceiling, including room for the container runtime to start health checks. Aggregate resident memory needs an effective cgroup limit. |
| V8 old space | 128 MiB for PDF, 64 MiB otherwise. Native allocations are outside this heap. |
| Archive | Up to 30 unique originals and 64 MB per document. PDF input at most 16 MB, DOCX at most 10 MB, constrained by the API JSON body limit. |
| PDF | Up to 45 pages, viewport dimensions 150 to 2,400 points per side. Up to 1,550 pixels per side, 18 million characters of page images and text. |
| DOCX | 2,000 ZIP entries, 3 MB main XML, XML depth 128, 80,000 extracted characters. |
| Images | 6 million data URL characters, signatures at most 1 MiB. Up to 10,000 pixels per side, 16 million pixels for a document image, 4 million for a signature. |
| Composition | Up to 120 million uncached pixels per image loader. Output up to 2,600 pixels per side, or 1,024 for signatures. |

The parent still processes base64, normalised images, internally composed PDFs and database records. Browser previews render generated pages using PDF.js. Node permissions permit native add-ons for PDF and image parsing. A hostile native workload could compromise its parser environment. Limit ingress, memory, concurrent requests, replicas and disk usage, test hostile workloads and keep runtimes current. This is an engineering control with no independent security certification.

## Integrity checks

The originals API requires a workspace editing session. It refuses viewer, service, personal link and cross-workspace access. A SHA-256 digest and installation MAC authenticate the original and its document, revision, filename, kind and preservation status at download. The UI checks the digest against the selected upload and again when saving. The audit trail records the digest. The original remains separate from exported signing evidence and credentials.

Run the following against the [isolated test environment](TESTING.md).

```sh
node --import tsx --test tests/image-safety.test.ts tests/pdf.test.ts tests/imports.integration.ts
npm run test:e2e -- --grep 'import PDF pages'
```

The Linux probe removes Node permission flags and tests denial of a host loopback listener and workspace path. Integration checks cover duplicate uploads, stale revisions, original-byte retrieval, damaged files, protected content, cross-workspace denial and corruption detection.
