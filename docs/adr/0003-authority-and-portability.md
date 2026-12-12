# Close setup, recheck delivery and let recipients keep a copy

Accepted for 2.0.0-alpha.2.

- Keep first-owner creation inside a transaction with an advisory lock. Recheck for an existing workspace after acquiring it. An invitation can introduce a member without reopening installation provisioning. Repeated launches check a digest of the schema scripts and skip unchanged alterations.
- The local launcher selects a supported runtime in its own process. It binds both services to loopback and generates an installation secret independently from the PostgreSQL role passwords. The initial setup code rotates on restart. The persistent installation key remains stable.
- The normal studio sends the SHA-256 of the PDF shown in review. At freeze the application rerenders, compares bytes, validates routing and records the commitment. The digest is an additional freshness check. Routing rules, revision checks and recipient permissions stay on the server.
- Separate recipient authority from workspace membership. The action completing a document creates a distinct 256-bit ticket for a single signed copy. Its hash is consumed atomically. The original action cannot be replayed. A client connection lost after commit can lose the copy, so the sender retains a retrieval path.
- Bind the encrypted message, routing details and current recipient grant in one message authentication code. Refuse unbound historical work. Recheck the current link, code or internal membership immediately before dispatch. A provider submission cannot be recalled. The worker still needs retries and receiver deduplication.
- Compare the selected PDF locally. Sign the evidence at completion, preserve a portable copy and provide an offline verifier. The exported public key is a convenience. Long-term verification needs a separately authenticated key.
- Move native decoders into short-lived children with restricted inputs and queue limits. A child shares the operating system identity. Keep public upload handling behind the isolation gate in R01.
