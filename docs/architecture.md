# Authentication, authorization and deployment

The provider serves identity interactions, OIDC endpoints, account operations and a separate administrative area. Clients are identified by their client ID, registered callback, policy and deployment environment. A static catalog can constrain specific deployments. New applications use the console and database registration. A redirect URI never acts as a wildcard for another environment.

The site receives an authorization code and validates issuer, state, PKCE, nonce, signature, expiry and audience before mapping issuer and subject. It creates a local session only if the business application accepts the user. An application with no policy binding denies access. Registration never grants an administrative role. For enhanced admission the site performs server-only exchange, online checks, release and optional revocation cleanup. Short-lived notice leases protect concurrent workers.

The gateway separates the public, private, service and operational channels. Only verified ingress adds internal proof. The application does not trust browser-provided role headers. Database credentials, key material, snapshots and deployment configuration remain outside source control. Follow the [self-hosting guide](self-host.md) for first use.

See the [SDK decisions](https://github.com/Seeridia/seer-sdk/blob/main/docs/decisions.md) and [browser contract](https://github.com/Seeridia/seer-sdk/blob/main/contracts/host.md).

## Access changes

Check the account and client, exact registration, network, required groups and current authentication first. Walk the application’s rules in order. Match any included subject and all required conditions. An exclusion skips that rule. The first match wins. Otherwise use the application’s default, which starts closed. Ask for consent only after access is allowed.

Review the affected applications and sessions before publishing. The editor makes a local copy of a shared rule by default. Member changes are checked against the final group list, rule order and saved tests. Expiry runs from admission exchange. Requiring a private connection or fresh MFA caps admissions at 30 minutes. Raising the limit does not prolong existing sessions.

After an upgrade, older bearer tokens have no verifiable transaction binding. Allow five minutes for them to expire or handle a UserInfo 401 by restarting authorization.

## Same-page integration test

Build Authority and install the SDK dependencies in a trusted adjacent checkout. Run the following command from the Authority root.

```sh
SEER_SDK_SOURCE=../seer-sdk ./node_modules/.bin/tsx scripts/sdk-embedded.ts
```

This starts an isolated PostgreSQL database and local TLS origins. The test covers the source SDK, the production build of Authority, cancellation, consent, draft recovery, site authorization and logout. The regular SSO lab separately checks compatibility with the published SDK.
