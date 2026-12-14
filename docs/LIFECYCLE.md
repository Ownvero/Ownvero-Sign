# Agreement lifecycle

Use synthetic information on an isolated installation. The steps below exercise the workspace permission model and local workers. No third-party service is required for manual signing. Use a local SMTP sink to test notification delivery.

## Walk through a service warranty

1. Create **Avon Workshop**. As owner Mia, invite Luca as an editor and Quinn as a viewer. Have each person join in a separate browser context. Keep setup and invitation codes private.
2. In **Approvals → Workspace approval rules**, Mia adds **Annual maintenance**, chooses Luca and enters **Facilities** as the department. Leave other conditions blank. Use two different people to own and review drafts.
3. In **Documents → Contract requests**, Quinn requests **Equipment support** for **Avon Foundry**. Enter **Services** for contract type, **Facilities** for department, and a short brief. Mia accepts the request and writes “Warranty lasts twelve months.” The brief remains in the request history. Only the title and structured terms carry into the draft.
4. In **Write → Negotiate a passage**, select that sentence in the editor. Create a guest link and check every character in the confirmation prompt. Copy the link immediately to a private test browser. Propose “Warranty lasts eighteen months.” with a comment. The guest can only read the passage and its thread. Mia reviews the redline, replies or accepts the proposed wording. Acceptance saves a new version. Check that the guest can no longer reload the discussion.
5. Add a signer, wait for **Saved**, and confirm the recipient and commercial terms. In Luca’s browser, open **Approvals → Review version**. Check the PDF, terms, fields and recipient addresses. Approve this version. Changing anything in the saved draft after this step requires another review. **Request changes** blocks the current version. Save a corrected draft to return it to review.
6. Mia reviews the PDF again and routes it. Complete any recipient approvals and release the document for signature. In the signer’s separate browser, review and sign. Inspect the completed record and compare the final bytes with the exported evidence.
7. Set the expiry and notice period. Add an assigned obligation. Use **Repeat every (days)** for fixed day intervals, then choose separate team members for overdue notices. Completing a recurring occurrence creates one next occurrence from its due date. Stop repeating on the current occurrence before closing the series.
8. Start a renewal or choose **Propose a change** to draft an amendment, variation, extension or termination. Review proposed dates and wording, add the necessary parties, and route separately. Signing such a document does not make a legal determination about the original or automatically update its tracked terms.
9. In **Agreements → Update agreements together**, select records and review their old and new notice periods or archive status. Check the changed records and their timelines. Verify archived records remain accessible with their signed PDFs. Archiving stops renewal alerts and hides effective, notice and expiry calendar dates. Existing obligations remain active. Restoration re-enables future tracking. Previously dispatched alerts are not sent again for the same end date.

## Who can do what

| Operation | Boundary |
|---|---|
| Submit a request | A signed-in workspace member. Viewers can list their own requests. Editors and owners can process the workspace queue. Accepting the same request twice returns the same draft. |
| Share a passage | An owner or editor chooses the exact saved text. A guest link is a bearer credential. It conveys no claim of identity or authority to approve, modify a draft, or sign. |
| Discuss a passage | Guest and team messages are labelled separately. Each room permits 40 messages, each passage up to 3,000 characters, and each version up to five active rooms. Message order is checked before writing. The screen polls every eight seconds for five minutes while visible and also has a refresh action. |
| Close guest access | Close a room, save another version, freeze the draft or remove the sharing member’s editing access. Links expire after seven days. Restoring access to the member does not restore the link. Link closure cannot recall copies already read. The installation retains closed messages with the document. |
| Manage rules | Only the owner may publish or retire rules. The database records actors and times. Rules apply immediately. Retirement removes a requirement even on a pending draft. A suspended reviewer blocks the affected rule. |
| Review | Only the designated active owner or editor, signed into the workspace and different from the draft owner. A review binds the rule, document, saved revision, routing and SHA-256 of the PDF. It grants no recipient signing authority. |
| Send | Owners or editors must satisfy every matching rule. A newly applicable rule at release may require voiding and replacing an already frozen request. Previously issued recipient authority is separate. |
| Update a portfolio | Owners or editors can review up to 50 completed native agreements in one workspace. The reviewed set, proposed change, actor and prior values must still match under lock. All changes commit together. Legacy records and records awaiting erasure are excluded. |

## Rule matching and operational limits

Type and department match exact trimmed names without regard to case. Risk is a minimum on the scale Low, Medium, High. The financial threshold is inclusive. Compare against the larger of the recorded contract value and included quoted charges for the first year, counting monthly charges twelve times. Each specified condition must match. An unknown field or an amount in another currency conservatively satisfies that condition. The user supplies the classification. Incorrect or deliberately understated metadata needs human review. Use an unconditional rule for transactions that always require review.

The draft owner cannot approve their own draft. Editors can contribute edits to other people’s drafts, including those they review. This workflow does not enforce independence from every contributor. Access codes entered only at send time are outside the internal review. Recipient approval, consent and signing remain separate. Each personalised copy has its own identity and content. A workspace approval cannot be transferred to a bulk or reusable-form copy. Prepare individual drafts when these rules apply.

Escalations go to up to three additional active workspace members, one stage per overdue calendar day in database time. With configured mail, the worker can queue multiple overdue stages on recovery. It checks the task, recipient and stage before each attempt. A provider can still accept a message during concurrent revocation. No inbox-delivery guarantee follows. The calendar and next actions work without a mailbox. Fixed-day recurrence does not model business holidays or month-end conventions.

These workflows support passage negotiation and optimistic revision conflicts. There is no simultaneous character-level merging, complete Word change tracking, or OCR of image-only pages. Workspace access to documents is shared. Guests never receive workspace access. Avoid including confidential context in externally shared excerpts. Pending and declined intake requests remain in the database and backups. Define a reviewed retention policy before using real information.

## Local verification

Use [the disposable test environment](TESTING.md) and run the following in the source directory.

```sh
npx tsx --test tests/policies.test.ts tests/lifecycle.integration.ts tests/obligations.integration.ts tests/smtp.integration.ts
npx playwright test tests/lifecycle.spec.ts
```

The browser test requires the compiled server against a separate empty browser database with setup enabled for test workspaces. It exercises request intake, a guest proposal on a 390-pixel viewport, approval in a separate session, manual signature and linked renewal. The HTTP suite also checks workspace isolation, reactivation, stale reviews, altered plans, repeated completion and unchanged signed bytes. The SMTP test uses a loopback sink.
