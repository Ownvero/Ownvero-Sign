# Rebuild log

1. Inspected source and release graph, resolved four foundations and attached the independent worktree. Replayed all 44 historical migrations against a disposable PostgreSQL 17 cluster. See docs/BASELINE.md and docs/adr.
2. Added validated draft contracts, exact pricing, routing, organisation onboarding, session controls, MFA enrolment, invites, API scopes, draft revisions and activity. Domain tests and the first PostgreSQL isolation and stale-write test passed. Upgraded PDF.js after dependency audit.
