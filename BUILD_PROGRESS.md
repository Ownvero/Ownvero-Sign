# Rebuild log

1. Inspected source and release graph, resolved four foundations and attached the independent worktree. Replayed all 44 historical migrations against a disposable PostgreSQL 17 cluster. See docs/BASELINE.md and docs/adr.
2. Added validated draft contracts, exact pricing, routing, organisation onboarding, session controls, MFA enrolment, invites, API scopes, draft revisions and activity. Domain tests and the first PostgreSQL isolation and stale-write test passed. Upgraded PDF.js after dependency audit.
3. Connected PostgreSQL approvals to frozen PDFs, sequential and parallel routing, recipient consent, single-use links, a transactional mail queue, evidence signing and lifecycle actions. The integration test passed concurrent completion, replay denial and post-sign terms preservation. PDF checks and limits are in docs/PDF.md.
4. Production bundle served on loopback. Chrome completed the owner → reviewer → signer → renewal journey. Tested archived V1 file reconciliation and application-level PostgreSQL restore. Compose config passed. Container launch not available here.
