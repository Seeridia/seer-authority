# Authentication, authorization and deployment

The provider serves identity interactions, OIDC endpoints, account operations and a separate administrative area. Clients are identified by their client ID, registered callback, policy and deployment environment. A static catalog can constrain specific deployments. New applications use the console and database registration. A redirect URI never acts as a wildcard for another environment.

The site receives an authorization code and validates issuer, state, PKCE, nonce, signature, expiry and audience before mapping issuer and subject. It creates a local session only if the business application accepts the user. A successful sign-in can result in pending review. A missing binding never establishes an administrator session. For enhanced admission the site performs server-only exchange, online checks, release and optional revocation cleanup. Short-lived notice leases protect concurrent workers.

The gateway separates the public, private, service and operational channels. Only verified ingress adds internal proof. The application does not trust browser-provided role headers. Database credentials, key material, snapshots and deployment configuration remain outside source control. Follow the [self-hosting guide](self-host.md) for first use.

See the [SDK decisions](https://github.com/Seeridia/seer-sdk/blob/main/docs/decisions.md) and [browser contract](https://github.com/Seeridia/seer-sdk/blob/main/contracts/host.md).
