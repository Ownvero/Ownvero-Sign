# Document and signature images

PACTORA accepts single-frame PNG and JPEG data URLs for PDF composition and image signatures. Browser rendering of imported PDFs and DOCX files happens separately. This decoder does not inspect general attachments, original imported documents or legacy evidence for malware.

## Processing

The API checks the declared format against container headers and dimensions. It rejects malformed lengths, PNG animation markers, PNG data after the end marker and unsupported JPEG framing. A valid header alone never authorizes embedding.

Each uncached image goes over standard input to a fresh Node process. The executable, module and arguments are selected by application code. The child receives only three resource tuning variables. Application credentials, signing keys, Node preload flags and integration settings are excluded from its environment. No upload names, URLs or local input paths are passed on the command line. The worker restricts [Sharp input operations](https://sharp.pixelplumbing.com/api-utility/#block) to PNG and JPEG buffers, applies orientation, resizes without enlarging, rejects blank signatures and re-encodes without preserving metadata. The API checks the resulting image before embedding with pdf-lib. Original data in stored draft revisions remains subject to normal access and retention controls.

| Per-process or image limit | Value |
| --- | --- |
| Active child jobs per API instance | 2 |
| Waiting jobs per API instance | 8, up to 5 seconds |
| Input | 6,000,000 characters in a data URL. Signature bytes limited to 1 MiB |
| Declared input | 10,000 pixels per side, 16 million pixels per image, 4 million for signatures |
| Total input per image loader | 120 million pixels, with repeat image reuse |
| Output | 2,600 pixels per side, 1,024 for signatures, 28 MiB pipe buffer |
| Time | 5 seconds for Sharp processing and an 8-second parent deadline with forced termination |
| Memory | 64 MiB V8 old space, disabled Sharp cache, single-thread concurrency, resident memory sampled every 40 ms with a 256 MiB stop threshold |

## Deployment boundary

Process separation contains ordinary native crashes. Both processes run under the same OS account. [Node permissions](https://nodejs.org/docs/latest-v22.x/api/permissions.html) restrict ordinary JavaScript filesystem and process operations. Native add-ons are expressly allowed. Memory sampling can miss brief spikes, and the heap ceiling excludes native allocations. The worker shares host network access. The API still handles base64, the normalized image and PDF composition. No kernel-enforced decoder sandbox or hard resident memory ceiling is provided.

Before accepting hostile public traffic, enforce aggregate CPU, memory, process and request limits, test representative concurrency, and use a separate least-privileged execution environment for stronger filesystem and network isolation. Keep Sharp and its native dependencies current. Per-instance queue limits multiply across replicas. A failed worker rejects the image. There is no automatic in-process decoding fallback.

The standalone, Docker and local launcher builds compile `server/image-worker.ts` into `dist/server/image-worker.js`. Source tests use Node 22.22+ with native type stripping. The optional Vercel profile explicitly packages the compiled worker and native dependencies. Confirm child process support, platform-specific binaries, function size, time and payload limits on the actual host before relying on it.

## Checks

Run `node --import tsx --test tests/image-safety.test.ts tests/pdf.test.ts tests/portability.test.ts`. Local macOS tests also exercised the compiled worker through both ordinary and simulated hosted path selection. A real Vercel runtime, Linux container and kernel isolation were outside that verification.
