# Separate external authority from the core workflow

Accepted for the evaluation build.

- Treat a personal link as a credential. Signing uses a fragment and a one-use nonce with an installation authentication tag. The sender can see active personal links for manual sharing. Codes and emailed verification are additional controls. A workspace account alone never authorises a recipient action.
- Account suspension closes active sessions and removes the editor's reusable forms. Already issued personal links are a separate authority. An administrator responding to an incident should void affected requests or replace active links. Check queued notifications separately.
- Preserve the original approved PDF and issue a distinct final PDF. A completed agreement has a separate receipt that binds both hashes, the certificate, routing commitment and event chain. The application key and optional operator certificate have separate verification paths. Backing up the database alone cannot recover the installation.
- Keep the external delivery call outside the envelope transaction. Delivery is at least once. A consumer accepts a signed notification into a durable inbox keyed by delivery ID. After a lost acknowledgement, a repeat can return success without processing the work twice.
- Draft version comparison uses bounded token edits. The server still checks the saved revision. Individual reverts pass through the same undo and autosave path as ordinary edits. For extensive rewrites, show the full text and use whole-version restore.
- The model boundary accepts a reviewed source version and explicit consent per request. Output has no action channel. A user must create any resulting obligation through the ordinary permission checks.
