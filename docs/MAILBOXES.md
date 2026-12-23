# Connect a workspace mailbox

A workspace owner can authorise **one shared sender** for the organisation. Use a dedicated account the organisation controls. All authorised senders can trigger messages through it. The provider receives recipient addresses, message text, access links and codes, and completed PDF attachments when those are sent. Obtain permission for that processing before connection. Keep client secrets on the server and redact callback query strings in reverse-proxy logs.

Use the exact `APP_URL` origin and the callback path below. Register a confidential **web application** with each desired provider. Leave both client variables unset to hide a provider. Use HTTPS for non-loopback deployments. If the origin is changed, update redirect registrations and reconnect. Apply any additional app verification or administrator consent required by the provider or tenant.

| Provider | Server variables | Redirect path after APP_URL | Delegated scopes |
|---|---|---|---|
| Gmail and Google Workspace | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `/api/mailboxes/callback/google` | `openid email https://www.googleapis.com/auth/gmail.send` |
| Outlook and Microsoft 365 | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | `/api/mailboxes/callback/microsoft` | `offline_access User.Read Mail.Send` |

- **Google.** Enable Gmail API, configure the consent screen and grant access to intended users. The [server OAuth flow](https://developers.google.com/identity/protocols/oauth2/web-server) requests offline access and explicit consent. Ownvero Sign reads the verified address from [UserInfo](https://developers.google.com/identity/openid-connect/openid-connect) and uses [Gmail message submission](https://developers.google.com/workspace/gmail/api/guides/sending) with base64url-encoded MIME.
- **Microsoft.** Configure a web redirect for an application supporting the intended organisational and personal accounts through the common endpoint. Use the [authorisation code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) and delegated permissions. Ownvero Sign requests the sender address from [Graph /me](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) and uses [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0) with base64 MIME. The account needs a working mailbox. No shared-mailbox impersonation or tenant-specific authority is implemented.

## Owner workflow

1. Restart the application after installing the credentials. For Compose, pass the four variables through the application service environment as appropriate.
2. In Settings, review the shared-sender consent. Choose the provider, authenticate and approve the requested permissions. Confirm the displayed address before allowing use.
3. Use a controlled test workspace to check delivery and returned errors. A connected mailbox takes priority over SMTP. If that mailbox fails, the job retries through the queue. An active connection never silently falls back to SMTP on failure.
4. To rotate or remove authority, disconnect in Settings. This removes local encrypted credentials. Pending jobs use the connection present at dispatch, including any configured SMTP fallback after disconnection. Check outstanding jobs before changing senders. Google revocation is attempted on disconnect. Check Google account access if the request fails. For Microsoft, separately [revoke application permissions](https://support.microsoft.com/en-gb/accounts-billing/work-school/edit-or-revoke-application-permissions-in-the-my-apps-portal) or have the tenant administrator remove the grant. Restored backups may contain earlier tokens. Keep recovered workers offline until grants and queued deliveries are reviewed.

## Controls and limits

Starting a connection requires an owner session and an explicit consent flag. The ten-minute exchange uses S256 PKCE, a one-use hashed state and an independent HttpOnly browser cookie restricted to the callback path. The callback checks the provider, workspace, active initiating session and current owner role. The normal session cookie retains its strict same-site policy. Grant material is encrypted using the installation key and checked against the organisation, owner, client ID, provider and address. A mailbox row lock serialises refresh and dispatch. API keys cannot configure delivery.

The worker reuses the job’s message ID. A crash after provider acceptance can cause a repeat attempt. API success means submission only. There are no inbox or bounce receipts. Provider message-size limits apply, including MIME and base64 expansion. There is no resumable upload path. Failed permission checks, expired grants, provider limits or network failures may require reconnecting or retrying. Delivery errors shown to owners exclude raw provider bodies.

## Evidence and remaining checks

Run `node --import tsx --test tests/mailboxes.test.ts` for the provider-boundary fixtures. For the HTTP and PostgreSQL test set `MAILBOX_TEST_URL` to a dedicated disposable database named `ownvero_sign_mail_test`, initialised with `server/schema.sql`. The test installs the mailbox tables and removes its generated records. It mocks provider responses and never contacts a live mailbox.

Local testing exercised both providers’ authorisation URLs and MIME formats, owner restrictions, browser binding, expired sessions, provider mismatch, replay denial, encrypted credential binding, concurrent refresh, token rotation, denied delivery, recovery and disconnection. Live consent, provider policies, actual submission and remote revocation remain unverified. Do not use these fixtures as delivery evidence.
