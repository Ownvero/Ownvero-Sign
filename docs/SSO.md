# Optional OpenID Connect sign-in

The operator can configure one identity provider for this installation. An existing workspace member explicitly links one external account to their own local account. This feature does not provision users, change roles, authenticate document recipients or require an external provider for ordinary sign-in.

## Operator setup

1. Register a confidential web client at a trusted provider. Use an exact redirect URI of `APP_URL` followed by `/api/oidc/callback`. Use an HTTPS public origin. The provider must support [OpenID discovery](https://openid.net/specs/openid-connect-discovery-1_0.html), authorisation code flow, a query-mode GET callback, S256 PKCE, RS256 ID tokens, a public JWKS and client_secret_basic authentication.
2. Set `OIDC_ISSUER` to the exact HTTPS issuer identifier from discovery metadata. Include the tenant path and preserve a trailing slash only if the issuer includes it. Do not enter the discovery document URL. Set `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` through server-side secrets. Keep redirect query strings out of proxy and application logs. Restrict outbound requests to trusted provider infrastructure.
3. Restart the app. Missing or invalid configuration disables new OIDC connections. Metadata and signing keys are fetched during the flow. Keep the issuer registration and its DNS under trusted administration. Before enabling it for staff, verify the issuer, redirect URI, signing-key rotation and recovery account in an isolated deployment.
4. To disable the integration, clear the three settings and restart the service. Revoke access at the provider and review existing local sessions. Disabling the integration does not delete stored identity links or end existing sessions. A member can still unlink locally.

## Member experience

Sign in locally, open Settings, expand **Link identity**, enter your Ownvero Sign password and any required authenticator code, then continue to the provider. Choose your own account. Return to Settings to verify the linked issuer. Next time, use **Use single sign-on**. A member with local MFA must also complete the separate Ownvero Sign authenticator challenge.

To remove the link, use **Unlink identity** and confirm your local credentials. Unlinking invalidates other local sessions, pending factor challenges and pending links. Keep local credentials and recovery access available. Signing out of Ownvero Sign does not end the provider’s own browser session.

## Trust boundary

- Only the `openid` scope is requested. The identity key is the exact issuer and subject pair. A unique constraint prevents linking the same identity to multiple accounts, and each member has at most one link. A matching email address cannot establish a link. See [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability).
- A five-minute, single-use state record binds a hashed random state to the initiating browser, local session for linking, client, issuer and redirect URI. The PKCE verifier is encrypted with the installation key. A callback-only HttpOnly SameSite=Lax cookie permits the provider return while the application session retains SameSite=Strict. The callback consumes the matching state before exchanging the code.
- The implementation uses [openid-client grant checks](https://github.com/panva/openid-client/blob/main/docs/interfaces/AuthorizationCodeGrantChecks.md) for state, nonce and PKCE. It enables [explicit signature validation](https://github.com/panva/openid-client/blob/main/docs/functions/enableNonRepudiationChecks.md) against the provider’s keys. Access and ID tokens are discarded after the response is checked. See also [OAuth security best practices](https://www.rfc-editor.org/rfc/rfc9700.html).
- Local MFA challenges expire after three minutes or five failures. A fresh application session is created only after all required factors pass. Local sessions and permission checks govern subsequent actions. Treat changes of issuer ownership as a trust event and review every link before re-enabling access.
- No SSO-only enforcement, directory sync, role mapping, account federation across issuers, back-channel logout, automatic provider deprovisioning or independent identity certification is implemented.

## Local verification

Run `node --import tsx --test tests/oidc.test.ts`. For the full test, prepare a disposable database named `ownvero_sign_oidc_test` with the V2 base schema, then set `OIDC_TEST_URL` to its private PostgreSQL URL. The test creates the OIDC tables and removes its generated member records. With no explicit test URL the database case skips.

On 12 December 2026, local tests used PostgreSQL 17.3, openid-client 6.9.1, a disposable RSA key, real RS256 ID tokens and fixture responses for discovery, JWKS and the token endpoint. Checks covered absent browser binding, expired state, replay, duplicate identity, refusal to link by email, incorrect audience and nonce, modified signatures, PKCE, local MFA and unlinking. No live identity provider was contacted. Real account linking and provider compatibility remain unverified.
