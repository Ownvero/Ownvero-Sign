> Historical alpha.2 review. See [the RC security report](SECURITY_REPORT.md) for the latest evidence and limits.

# Security review for Ownvero Sign alpha.2

12 December 2026 · Application commit [f8119cc](https://github.com/kierantrestain/Ownvero-Sign/commit/f8119cc6363d176707e3e16392c9bcd2db4ab402)

**Keep this build on an isolated computer with synthetic data.** The review covered source code and local behaviour for onboarding, authentication, independent workspaces, the delivery queue, uploads, recipient actions and restored evidence. It provides no independent penetration test, compliance determination or provider assurance. Severity below describes impact if exposed to real customers.

## High priority before external use

**SEC-01 · Image processing shares the host security boundary.** [server/image-process.ts, lines 21–67](server/image-process.ts#L21) and [server/image-worker.ts, lines 4–43](server/image-worker.ts#L4). A native failure or memory spike could affect the installation. Children now receive restricted environment variables, image bytes on stdin, Node permissions, bounded concurrency and time limits. They run as the same OS user, with native add-ons and shared network access. Run decoders under a separate identity with kernel-enforced limits and restricted filesystem and network access. Test damaged files and peak loads. Browser PDF and DOCX imports have their own resource risks. [Upload limits](docs/UPLOADS.md) and [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

**SEC-02 · Identity depends on recipient link custody.** [server/workflow.ts, lines 41–50](server/workflow.ts#L41) and [lines 279–339](server/workflow.ts#L279). An active unprotected link allows its holder to act. Owners and document creators with edit access can retrieve active links for manual sharing. Viewer and service credentials cannot. A pre-send warning flags missing additional protection. Guided drafts use email codes when mail is configured. Establish a per-transaction identity policy, require separate verification where needed, and replace or void affected requests after an incident. An emailed code in the same inbox cannot establish a person's real-world identity. [OWASP authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html).

**SEC-03 · Installation secrets and recovery copies need external protection.** [server/db.ts, lines 21–24](server/db.ts#L21), [lines 79–100](server/db.ts#L79) and [server/evidence.ts, lines 14–29](server/evidence.ts#L14). Losing the secret can prevent verification and decryption. Compromise can allow forged installation evidence and access to stored credentials. Document bytes and ordinary database dumps require separate encryption at rest. Control access to the host and backup storage, escrow keys separately, preserve independent public-key fingerprints, and rehearse rotation and loss. The browser uses the current installation key. A fully compromised host can change both the key and the page. [Recovery guide](docs/OPERATIONS.md).

## Medium priority

**SEC-04 · Operational security depends on deployment.** [server/app.ts, lines 70–123](server/app.ts#L70) and [server/auth.ts, lines 319–357](server/auth.ts#L319). Strict origin and JSON checks, no-store responses, body limits and per-instance throttles were tested locally. Validate reverse-proxy identity, shared rate limits, TLS, ingress and egress rules, dependency builds and tenant separation on the target. Local checks do not cover distributed load or a hosted environment.

**SEC-05 · Access recovery is limited.** [server/auth.ts, lines 184–236](server/auth.ts#L184) and [server/account.ts, lines 88–114](server/account.ts#L88). Recovery codes require a password. They cannot reset a lost password or independently replace a lost authenticator. New recovery codes require an authenticator. Safeguard passwords and recovery codes separately. Define verified factor replacement, owner transfer and access-review procedures. See [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) and [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

**SEC-06 · Delivery may race revocation.** [server/jobs.ts, lines 185–260](server/jobs.ts#L185). Job authentication and current authority are checked before calls to the mail or webhook provider. Revocation after that check cannot recall a message. Delivery can repeat after an acknowledgement failure. Older queued messages lack authentication and are cancelled. Drain old work before upgrade and reconcile every outstanding job. Keep restored workers offline until credentials, links and external side effects have been reviewed.

## Controls verified in this revision

| Control | Reproduction and evidence |
|---|---|
| Concurrent installation attempts | Only one owner succeeded. Invitations still worked. Unchanged schema startup did not block a live reader. [Bootstrap tests](tests/bootstrap.integration.ts) |
| Authenticator and recovery | Enrolment required a current password. Two concurrent uses consumed one code once. A second browser used a recovery code, leaving seven and invalidating the old session. [Chrome](tests/journey.spec.ts) |
| Revocation and workspace boundaries | Sessions, invitations and service keys can be revoked individually. Cross-workspace reads, suspended access and unauthorised writes were denied. [Membership](tests/membership.integration.ts) and [access](tests/bootstrap.integration.ts) |
| Recipient copy | The final concurrent signer received one download ticket. The returned bytes matched the stored final. Replay and expired tickets returned 410. [Workflow](tests/workflow.integration.ts) |
| Dispatch | The SMTP sink received no altered PDF or obsolete request after replacement, void, lockout, suspension, completed task or altered delivery metadata. [SMTP](tests/smtp.integration.ts) |
| Integrity and recovery | The browser, standalone verifier and independent PDF checks succeeded on the recorded synthetic completion. A changed comparison failed. All 27 restored table manifests matched. [Release evidence](FINAL_BUILD_REPORT.md) |

The npm dependency audit returned zero reported vulnerabilities at check time. See [SBOM](sbom.cdx.json), [raw test outcomes](docs/evidence) and [remaining release gates](DEFECT_REGISTER.md).
