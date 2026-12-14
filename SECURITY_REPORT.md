# Security and trust review · 14 December 2026

**Block external use and production migration.** This engineering review covers the RC in [the build report](FINAL_BUILD_REPORT.md). Independent security, privacy, legal, accessibility and trust-service assessments remain open. The [historical review](security_best_practices_report.md) records the alpha.2 findings. The [defect register](DEFECT_REGISTER.md) tracks R01–R14.

## Results and limits

| Boundary | Controls exercised | Residual exposure |
|---|---|---|
| Uploads | Linux namespaces and resource limits, isolated image, PDF and Office parsing, preserved originals, protected-content handling, hash and tenant checks. Compose parser had only the loopback interface, UID 1000, no application credentials and a read-only root. | This rootless host exposed its parent CPU, memory and PID limits. The requested 1 GiB, two CPUs and 128 PIDs were **not enforced as a group**. Effective per-process limits appear in [the container check](docs/evidence/rc1/compose.txt). Require delegated controllers, resource exhaustion tests and a target review before untrusted input. Native Mac and Windows lack equivalent confinement. |
| Identity and access | Separate workspace sessions, suspension, owner transfer, code plus TOTP recovery, signed OIDC fixtures, cross-tenant denial, service scopes, shared counters and origin checks. | Review proxy attribution, privileges, invitation handling, shared accounts, complete factor loss and access recertification. Workspace access loss need not revoke an independently held manual signing link. Reconcile outstanding authority separately. |
| Signing | Personalised PDF review digests in direct routing, approval release, batches and reusable forms. Concurrent signatures, expired authority, tampered evidence, duplicate submissions and cancellation tested. Policies can restrict sender link visibility and require an enrolled member factor. | The manual policy allows authorised senders to retrieve links. Mail and codes sent to one inbox share a failure mode. A recovery key can reveal the completed document. No independently verified civil identity, qualified signature or trusted archival time. |
| Custody | Independent AES and Ed25519 material on new installations, optional operator PKCS#12, offline verification, historical pins, credential rewrap and authenticated encrypted restore. | The process can use its own keys. A compromised host may forge its own evidence. Preserve the original HMAC secret for legacy grants and decisions. Require external key escrow, separate registration of pins, compromise response, volume encryption, restricted backups and retention review. |
| Operations | SMTP sink, lease recovery, retry and current-grant checks. Signed webhook delivery with lost acknowledgement. Verified amounts and duplicate or reordered Stripe fixtures. | A timeout can leave the sender uncertain. Confirm at the provider before replay. No external provider acceptance or settlement demonstrated. Webhooks can cover all workspaces. Restrict destinations, network egress, access to logs and processing of retained data. |
| Intelligence | Authorised source passages, local extraction, explicit model requests, quotas, reviewed output and separate credentials. | Treat imported documents and model replies as untrusted. A model endpoint sees the selected input. Require an approved processor, retention policy and adversarial evaluation before confidential use. No model has transaction authority. |

The upload worker originally failed intermittent rootless health checks at 1.5 GiB of virtual address space. The container runtime could not install its seccomp rules. Raising the address-space ceiling to 3 GiB allowed repeated checks while preserving seccomp. This ceiling differs from resident memory. The effective resource boundary remains an R01 gate. The new PostgreSQL image starts at UID 70. The rehearsal exposed permission failures for restricted host-mounted backup scripts and for the public notices. The final images carry the files under the correct service identity.

## Dependency and image checks

The [npm audit](docs/evidence/rc1/npm-audit.json) returned zero advisories for the locked graph. Gitleaks 8.30.1 reported no leaks in the Git history checked during packaging. Scans cannot prove the absence of credentials or vulnerabilities. Secrets, provider tokens, backups, operator certificates, signing URLs and private test material are excluded from the source package.

Trivy 0.77.0 used vulnerability database version 2 updated at 01:16 UTC on 14 December 2026. Counts below are high or critical **package findings**, which can include a single advisory reported against several installed packages. The [machine-readable report](docs/evidence/rc1/trivy.json) retains affected packages, versions, advisory identifiers, image IDs and scanner status.

| Linux AMD64 image | Critical | High | Decision |
|---|---:|---:|---|
| First application on Node 22 bookworm-slim | 2 | 58 | Rejected. Removed the builder, shell and npm from the final stage. |
| First database on PostgreSQL 17 bookworm | 4 | 126 | Rejected. Rebuilt from a pinned Alpine variant for fresh installations. |
| Alpine base including the gosu executable | 1 | 25 | Rejected. Eliminated root startup and removed the unused privilege helper. |
| [Final app and parser](docs/evidence/rc1/application.cdx.json) | 0 | 0 | Same distroless Node 24.24.0 image for both roles. |
| [Final PostgreSQL 17.12](docs/evidence/rc1/postgres.cdx.json) | 0 | 0 | Non-root startup, fresh named volume and packaged staging scripts. |

These results apply to the effective local image filesystems. Lower layers of the database image can still contain the removed base executable. The scanner warned that third-party SBOMs can affect application accuracy and that Alpine 3.25 was absent from its end-of-life list. Verify distribution support, vendor advisories, Node and database patch status independently. The scan does not qualify the host kernel, intermediate builds, bundled code hidden from the scanner, another architecture or future rebuilds. Refresh before distribution. Block any affected release on unresolved critical or high findings.

For reproduction, scan the exact loaded image IDs using `trivy image --scanners vuln --severity HIGH,CRITICAL IMAGE` with a current database. Generate inventories with `trivy image --format cyclonedx --output FILE IMAGE`. Review [the npm SBOM](sbom.cdx.json), [licence register](LICENCE_REGISTER.md) and the matching archive checksums. Run `gitleaks git --redact` in a trusted checkout. Keep raw scanner output private if it contains sensitive paths or findings.

## Operating restrictions

Use only an isolated machine and synthetic records. Keep loopback binding, disable external services and preserve the [key register](docs/KEYS.md). Before wider testing require independently reviewed TLS termination, host hardening, egress controls, incident response, tenant and deletion tests, monitored resource enforcement, provider approvals and a rehearsed restore with separately trusted material. Keep V1 available. No commercial or legal assurance follows from an automated test, operator seal or checksum.
