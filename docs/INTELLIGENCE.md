# Reviewing agreement text

Open **Review clauses and dates** on a non-legacy document. Local review works without a model, provider account or internet connection. Workspace members can read and search their own workspace’s prepared text. Editors and owners can review an extracted candidate, choose a title, date and workspace assignee, then explicitly add an obligation. The existing task service records that decision. The task title carries the source line number.

## Local behaviour

References count lines in the compiled body, beginning at one, including blank lines. Variables and conditional sections have been evaluated. Pricing lines generated during composition are included. Headers, footers, standalone imported page and image markers, raster content, signature marks and attachments are outside this review. A line number is separate from a rendered PDF page number.

- The first 30 candidates appear. Detection looks for selected English phrases including “must”, “shall” and “required to”, and valid calendar dates in YYYY-MM-DD or day, full English month and year order. Ambiguous dates, relative deadlines and implied obligations need human review. A date alone does not establish a duty.
- Search uses a case-insensitive substring within each line and shows at most 50 matches. Revision comparison detects line additions and removals including repeated occurrences, showing at most 50 per side. It trims the edges of lines and ignores movement and visual formatting. Check the original files for the full change history.
- Suggestions are temporary. Nothing is scheduled or written until an authorised member submits the task form. Review existing tasks before adding duplicates.

## Optional model requests

The operator can configure an [OpenAI-compatible chat endpoint](https://docs.ollama.com/api/openai-compatibility) that supports non-streaming chat completions. Leave the settings empty to disable this feature. No model is bundled.

| Variable | Meaning |
|---|---|
| INTELLIGENCE_URL | Full endpoint including its path, for example `http://127.0.0.1:11434/v1/chat/completions` for a compatible local server |
| INTELLIGENCE_MODEL | Exact model identifier recognised by the endpoint |
| INTELLIGENCE_KEY | Server-side bearer credential, required outside loopback |

Use HTTPS outside loopback and disallow redirects. In a container, loopback points to the container itself. Put credentials in the key setting only. The endpoint and model name are displayed to eligible members. Restrict network egress, inspect provider retention terms, and confirm authority to process the agreement before enabling the integration. A configured model may be operated by another organisation.

Editors and owners must confirm each request. The server checks the document revision, body and model configuration against the reviewed fingerprint. It sends the compiled source lines and query to the fixed endpoint only on that request. Avoid adding confidential information to the query. The server rejects unsupported references, tool requests, oversized replies and malformed output. The caller receives up to eight plain-text suggestions with excerpts resolved from the actual source lines. A matching line number cannot establish that a finding is correct. Verify meaning and context before acting.

Model review supports summaries, plain-language explanations, drafting alternatives, related-clause lookup and wording review. It has no tools or action permissions. It cannot change terms, tasks, amounts, access, signatures or evidence. Requests are bounded to 40,000 compiled characters and 2,000 nonempty text lines. Model quality, external availability and provider-specific context limits remain unverified.

## Test evidence

Run `node --import tsx --test tests/intelligence.test.ts`. Enable the database case with `INTELLIGENCE_TEST_URL` pointing at a disposable database named `pactora_intelligence_test` initialised using `server/schema.sql`. Tests exercised candidate extraction, invalid dates, source numbering, revision differences, search, missing consent, unsupported source references, role and organisation isolation, stale review rejection and absence of task writes during review. Model responses used local fixtures. No live provider received a request.
