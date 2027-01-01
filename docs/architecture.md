# Authentication, authorization and deployment

The provider serves identity interactions, OIDC endpoints, account operations and a separate administrative area. Clients are identified by their client ID, registered callback, policy and deployment environment. A static catalog can constrain specific deployments. New applications use the console and database registration. A redirect URI never acts as a wildcard for another environment.

The site receives an authorization code and validates issuer, state, PKCE, nonce, signature, expiry and audience before mapping issuer and subject. It creates a local session only if the business application accepts the user. An application with no policy binding denies access. Registration never grants an administrative role. For enhanced admission the site performs server-only exchange, online checks, release and optional revocation cleanup. Short-lived notice leases protect concurrent workers.

The gateway separates the public, private, service and operational channels. Only verified ingress adds internal proof. The application does not trust browser-provided role headers. Database credentials, key material, snapshots and deployment configuration remain outside source control. Follow the [self-hosting guide](self-host.md) for first use.

See the [SDK decisions](https://github.com/Seeridia/seer-sdk/blob/main/docs/decisions.md) and [browser contract](https://github.com/Seeridia/seer-sdk/blob/main/contracts/host.md).

## Account activity and logout receipts

The account activity feed records actions. Application notices report delivery separately. A successful logout or consent withdrawal ends the selected access at Authority. An application may still have its own session. The account page reads the 30 most recent action and application pairs within 24 hours from `GET /api/v1/me/logout-notices`. The browser origin and current account are checked on every request. Only acknowledged deliveries count as received, and all deliveries for that application and action must have been acknowledged. A failed delivery takes priority over pending deliveries. The response omits session identifiers, notice leases and credentials.

## External sign-in

Authority is the only OAuth client for each upstream connection. Deployment declares trusted adapters, fixed issuers and secret references. The private console tests the current configuration in a separate flow that creates no account or end-user session. The public catalog returns only labels and IDs allowed for a registered client. The same policy applies to shortcuts, callbacks, consent and reuse of an existing SSO session. Applications may narrow the platform scope. Authentication never grants admission on its own.

Keep GitHub's numeric subject and existing provider key. Use an issuer-specific namespace and the verified OIDC subject for Google and generic OIDC. Keep QQ reserved until its protocol can be verified. Reject duplicate issuers. Matching emails, names and avatars confer no rights. A new subject can create an account only during ordinary sign-in. Linking requires proof of the original account, its enrolled second factor when required, fresh authorization of the target identity, and explicit confirmation. Unlinking needs a different usable method. There is no account merge.

Migration 0016 preserves existing bindings and records the successful method per new session. When a restriction applies, a session of unknown origin must reauthenticate for new authorization. Planned shutdown blocks new sign-ins and requires a usable alternative for every dependent user. Emergency shutdown revokes tokens tied to the affected sessions before deleting those sessions. Sites maintain their own local sessions and should implement the existing online checks and revocation notifications.

## Access changes

Check the account and client, exact registration, network, required groups and current authentication first. Walk the application’s rules in order. Match any included subject and all required conditions. An exclusion skips that rule. The first match wins. Otherwise use the application’s default, which starts closed. Ask for consent only after access is allowed.

The console keeps unsent policy edits in memory, bound to the version at the start of the edit. A failed session check hides protected views and clears confirmation dialogs and one-time values. A retry restores policy input only for the same verified management session. An expired, changed or refused session discards it. A newer policy version requires a fresh review before any further publication.

Review the affected applications and sessions before publishing. The editor makes a local copy of a shared rule by default. Member changes are checked against the final group list, rule order and saved tests. Expiry runs from admission exchange. Requiring a private connection or fresh MFA caps admissions at 30 minutes. Raising the limit does not prolong existing sessions.

After an upgrade, older bearer tokens have no verifiable transaction binding. Allow five minutes for them to expire or handle a UserInfo 401 by restarting authorization.

## Same-page integration test

Build Authority and install the SDK dependencies in a trusted adjacent checkout. Run the following command from the Authority root.

```sh
SEER_SDK_SOURCE=../seer-sdk ./node_modules/.bin/tsx scripts/sdk-embedded.ts
```

This starts an isolated PostgreSQL database and local TLS origins. The test covers the source SDK, the production build of Authority, cancellation, password sign-in, a local signed Google fixture through the same-page picker and shortcut popup, consent, draft recovery, site authorization and logout. The regular SSO lab separately checks compatibility with the published SDK.
