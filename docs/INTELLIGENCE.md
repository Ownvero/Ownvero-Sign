# Agreement intelligence

Open **Intelligence** and select a document. The workspace shows a summary of dates, amounts, notice, risk candidates, topics, possible duties and policy matches. Type a question such as “How much notice to terminate?” and choose **Find passages**. Each result quotes the prepared text and gives the revision and line. Check the complete agreement before acting. No model, provider account or outgoing connection is needed.

**Compare with another document** shows lines unique to each document. On a document record, **Review clauses and dates** also searches literal phrases, compares earlier revisions and lets an editor or owner review an obligation before explicitly assigning a task. The task title carries the source line number. Check existing tasks before adding duplicates. These tools provide review cues only. They cannot determine enforceability, legal sufficiency, identity or compliance.

## What the local reviewer reads

- A workspace session authorises each document independently. Service keys and personal signing links cannot call these routes. The text reviewer excludes legacy archives. Direct document comparisons check both the current fingerprint and the other revision. A stale review requires reopening.
- Lines count from one in the compiled body including blanks. Outer whitespace is trimmed. Variables, conditional sections and included pricing lines have been evaluated. Headers, footers, standalone imported page and image markers, raster content, signature marks and attachments are outside the review. Lines and printed page numbers are different. No OCR runs here.
- The reviewer accepts up to 160,000 compiled characters over 6,000 lines, with 8,192 characters per line. It shows the first 30 results per group. Substring search and comparisons show up to 50 lines per side. Comparison counts repeated occurrences and ignores movement and edge whitespace.
- The local question tool counts Unicode words, removes common English question words and groups selected variants. It requires at least 75% of distinct query terms in a single non-heading line. It uses BM25 with k1 of 1.2 and b of 0.75 to rank up to five quotations. Questions without useful terms, those with more than 20 distinct content terms and those without qualifying passages return no answer. It never constructs a free-text answer from a partial match. Check negation and context in the quoted language.
- The recognisers cover common English obligation phrases, valid ISO dates, short and full English month names, numeric notice and payment periods, percentages and selected currency formats. They preserve units and quote the source. They do not infer a day count from a month, declare a date binding or convert a price into a payment. Textual numbers, implied obligations, ambiguous dates and locale-specific punctuation can be missed.
- Clause summaries quote the first matching body line per topic. A missing topic means that the recogniser found no matching language. The topic may be optional or worded differently. Automatic renewal, unlimited liability, unilateral changes, exclusivity and unfinished terms trigger review cues even when negated. No finding clears a contract for signature.

## Workspace playbooks

Owners can publish up to 20 uniquely named checks under **Manage the workspace playbook**. Each change writes a new version, actor and time. Concurrent edits against a superseded version fail with 409. Refresh before trying again. All workspace members can read current rules. Avoid including personal information in the checks.

- **Require an exact line** matches an approved line or one approved alternative. Capitalisation, punctuation and wording matter. The editor offers the current playbook wording in **Write** for manual insertion. Check variables and formatting against the compiled document.
- **Flag a phrase** uses a case-insensitive substring. It shows the first matching line. Interpret exceptions and context manually.

These are advisory wording checks. Signing authority, workflow approvals, document changes, charges and evidence are separate.

## Optional inference

Keep the endpoint settings empty to disable inference. A self-hosted or operator-authorised service may implement compatible [chat completions](https://docs.ollama.com/api/openai-compatibility) or [embeddings](https://platform.openai.com/docs/api-reference/embeddings). No model is bundled. A subscription login alone does not supply API access.

| Setting | Operator choice |
|---|---|
| INTELLIGENCE_URL, INTELLIGENCE_MODEL | Full chat completion endpoint and exact model name |
| INTELLIGENCE_KEY | Server-side chat bearer credential, required outside loopback |
| EMBEDDINGS_URL, EMBEDDINGS_MODEL | Separate embedding endpoint and model name |
| EMBEDDINGS_KEY | Server-side embedding bearer credential, required outside loopback |
| INTELLIGENCE_DAILY_LIMIT | Total attempts per workspace per UTC day across drafting, model review and embedding search. Default 20, valid range 1–200. Other values prevent inference. |

Use HTTPS beyond loopback. A container’s loopback refers to the same container. URLs may contain no user credentials, query or fragment. The browser displays the endpoint path and model name, so keep secrets out of both. Restrict egress to approved services and review retention and processing terms before configuring providers.

**Write** can draft a clause from a brief of 8–1,200 characters. Only the brief goes to the model along with fixed instructions. The server checks the draft revision and provider identity before requesting wording. Output must be plain text with no document directives. The sender must review the displayed suggestion and explicitly append it. Ordinary draft saving, undo and permissions still apply.

**Optional model review** allows owners and editors to inspect the exact lines before confirming one request. Review accepts up to 2,000 lines and 40,000 characters including separators. The model can summarise, explain, propose alternative wording and flag text for review. Model and embedding requests require a positive inclusive line selection and the current fingerprint. Earlier clients must supply the selection. The service sends the selected prepared text and the topic only. The fingerprint binds the document, revision, prepared body, endpoints and models.

The server refuses redirects, limits requests to 20 seconds, caps output sizes and reserves attempts in PostgreSQL before dispatch. An unavailable provider can still consume an attempt. The counter uses a separate pool of at most two connections so failed calls cannot roll back charges against this limit. Configure provider spending limits independently.

Prompt filtering catches some common embedded instructions. It cannot establish that a model followed the intended task. Model output has no tool or action channel. Chat review rejects malformed results, requests to invoke tools and references outside the selection. Up to eight suggestions appear with excerpts resolved from the actual text. A valid reference cannot prove the suggestion is true.

Embedding search accepts up to 64 selected lines and 12,000 characters. It compares the query vector with each line using cosine similarity and returns up to five source quotations scoring at least 0.45. The threshold is heuristic and requires validation with the chosen model. Vectors are discarded after the request. There is no persistent semantic index.

## Evaluation and reproduction

Run the following with the disposable PostgreSQL setup from [TESTING.md](TESTING.md). The database case needs INTELLIGENCE_TEST_URL pointing at a database named ownvero_sign_intelligence_test with server/schema.sql applied. Browser checks need a fresh local test server with multiple workspace creation enabled.

```sh
node --import tsx --test tests/analysis.test.ts tests/analysis-holdout.test.ts tests/intelligence.test.ts
npx playwright test tests/intelligence.spec.ts
```

The initial [holdout](../tests/analysis-holdout.test.ts) was authored after freezing the local recognisers. SHA-256 of server/analysis.ts was `2d567b759bdbbaca97be54821ca954faf1853e59adfdbe4c24c79d4a26965b59`. Each of 12 synthetic mini-agreements has manually labelled facts, a question with a relevant line, an unsupported question and a replacement clause. No provider participated in scoring.

| Check | Initial result |
|---|---|
| Exact typed fact and source line precision | 31 correct of 31 returned |
| Exact fact recall | 31 of 36 labelled facts |
| First passage matched the requested line | 9 of 12 |
| Unsupported question returned no passage | 12 of 12 |
| Literal quote matched the indicated source line | 63 of 63 returned references |
| Replacement detected on both sides | 12 of 12 |

Missed facts included a duration written as words, a European-formatted amount and three duties with less explicit language. The three missed questions used word forms or extra words that the local search did not resolve. This small synthetic set measures literal fidelity and simple retrieval only. It gives no estimate of general legal accuracy or language-model reliability. Keep fresh private evaluation cases separate when changing the rules.

The HTTP and browser checks cover role restrictions, cross-workspace denial, stale fingerprints, concurrent policy updates, failed provider budgets, local cited search, comparison and approved alternatives. Chat and embedding behaviour used controlled fixtures only. No live provider, qualified legal review or real customer agreement was exercised.
