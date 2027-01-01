# SEER Authority

[中文](README.zh-CN.md) · [Documentation](https://authority-docs.seeridia.top/en/) · [SDKs](https://github.com/Seeridia/seer-sdk) · [Releases](https://github.com/Seeridia/seer-authority/releases)

SEER Authority is a self-hosted OpenID Connect identity provider with an account portal and private operator console. Integrate with a standard confidential OIDC client or add a same-origin login to an existing application using SEER SDKs.

Administrators can issue scoped personal access tokens in the private console. Start with [the management API](https://authority-docs.seeridia.top/en/management/), [MCP setup](https://authority-docs.seeridia.top/en/management/mcp/) and [the OpenAPI contract](docs/contracts/management.openapi.json).

## Local demo

Try Blog and Notes with one disposable identity. Use Node.js 24, npm 11 and OpenSSL on a non-root Unix account. No Docker, cloud account, real mailbox or GitHub OAuth app is required. The lab fetches three pinned public artifacts and validates [their SHA-256 hashes](tests/support/sdk.sha256). For offline use after installing dependencies, point SEER_SDK_PACKAGES to the local release archives.

```sh
git clone https://github.com/Seeridia/seer-authority.git
cd seer-authority
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run demo:sso
```

Use the opened browser. Start a draft, sign in using the prefilled test identity, accept the requested scopes, then visit Notes and continue with the same identity. Signing out at one site leaves the other site's session untouched. GitHub is simulated locally, including first registration without an email address. Do not enter real credentials. Close the test browser to discard the database and ephemeral state. On headless hosts run `npm run build && npm run test:sso`.

## Self-host and connect a site

For Linux AMD64, use the [v0.4.0 images](https://github.com/Seeridia/seer-authority/releases/tag/v0.4.0) with the matching Git tag. [Verify the attestations and checksums](docs/images.md) before [installing from GHCR or the offline archive](https://authority-docs.seeridia.top/en/self-host/). The [historical v0.1.0 release](https://github.com/Seeridia/seer-authority/releases/tag/v0.1.0) lacks embedded sign-in and these attestations.

From v0.3.0, update the web and gateway together. No new database migration or SDK upgrade is required.

Upgrading from [v0.2.1](https://github.com/Seeridia/seer-authority/releases/tag/v0.2.1) or earlier? Back up and rehearse migration `0016` and the matching database grants in isolation. Keep your GitHub credentials and callback URL. Existing account links carry over. New Google and generic OIDC connections start disabled. QQ sign-in is unavailable.

Start with [the operator guide](docs/self-host.md). The Compose setup binds TLS listeners on loopback. Supply your own HTTPS origin, certificates, SMTP credentials and private access controls before use. Follow the one-time first administrator procedure. There is no default administrator or universal password.

In the operator console, create a client per environment. Grant only the necessary scopes, register the exact callback URL, deliver credentials out of band and explicitly enable the client. The issuer is the configured HTTPS origin followed by `/api/auth`. Read its discovery document at `/api/auth/.well-known/openid-configuration`. Standard web clients use authorization code with S256 PKCE, state and nonce. The [Spring Security sample](examples/standard-oidc) uses standard middleware. The [SDKs](https://github.com/Seeridia/seer-sdk) support PostgreSQL or Redis sessions, Python, and optional [enhanced admission](docs/contracts/access.openapi.yaml).

New accounts inherit the application’s default access decision. New clients start closed. Bind an access policy before sending users to the application. For embedded sign-in, use Authority v0.2.0 or later with matching browser and backend SDKs, version 0.2.0 or later. See the [integration notes](docs/architecture.md).

Set `SEER_FRAME_ORIGIN` for the public frame and `SEER_PRIVATE_FRAME_ORIGIN` for the private frame on both Web and the gateway. Use separate HTTPS hosts. A public frame cannot prove private access. Private apps need the private frame and its WebAuthn related origin. Each app backend sets only `SEER_FRAME_ORIGIN` to the [selected frame](https://authority-docs.seeridia.top/en/self-host/#embedded-host).

Applications decide who can perform administrative actions. Business authorization remains in the relying application. A registration-only policy cannot grant a privileged session. Enhanced admission requires the service identity and an online check. Keep private and public traffic separated. Never use a deployment's live credentials or database with the demos.

## Develop and verify

- `npm run verify` runs formatting, types, gateway, database, account, console and browser tests, ending with the SDK integration.
- `npm run test:standard` runs the standard client check with Maven and Java 21 after a build.
- `bash deploy/smoke.sh` uses an isolated non-root Linux Docker runner. No production controller is involved.
- [apps/docs](apps/docs) owns both language versions, local search and its own lockfile. Pull requests build and test the static site. Main publishes it through GitHub Pages.

The source tree is a public baseline for new deployments. Review existing deployments individually before importing data. Tag builds publish separate web and operations images, SBOMs and provenance. The repository has no production deploy step. See [support and migration notes](CHANGELOG.md), [contributing](CONTRIBUTING.md), [security](SECURITY.md) and [license](LICENSE).
