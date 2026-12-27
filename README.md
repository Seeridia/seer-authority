# SEER Authority

[中文](README.zh-CN.md) · [Documentation](https://authority-docs.seeridia.top/en/) · [SDKs](https://github.com/Seeridia/seer-sdk) · [Releases](https://github.com/Seeridia/seer-authority-oss/releases)

**Public preview.** Self-hosted OpenID Connect identity provider, account portal and private operator console. Integrate with a standard confidential OIDC client or add a same-origin login to an existing application using SEER SDKs.

Administrators can issue scoped personal access tokens in the private console. Start with [the management API](https://authority-docs.seeridia.top/en/management/), [MCP setup](https://authority-docs.seeridia.top/en/management/mcp/) and [the OpenAPI contract](docs/contracts/management.openapi.json).

## Local demo

Try Blog and Notes with one disposable identity. Use Node.js 24, npm 11 and OpenSSL on a non-root Unix account. No Docker, cloud account, real mailbox or GitHub OAuth app is required. The lab fetches three pinned public artifacts and validates [their SHA-256 hashes](tests/support/sdk.sha256). For offline use after installing dependencies, point SEER_SDK_PACKAGES to the local release archives.

```sh
git clone https://github.com/Seeridia/seer-authority-oss.git
cd seer-authority-oss
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run demo:sso
```

Use the opened browser. Start a draft, sign in using the prefilled test identity, accept the requested scopes, then visit Notes and continue with the same identity. Signing out at one site leaves the other site's session untouched. GitHub is simulated locally, including first registration without an email address. Do not enter real credentials. Close the test browser to discard the database and ephemeral state. On headless hosts run `npm run build && npm run test:sso`.

## Self-host and connect a site

For Linux AMD64, download the [v0.1.0 image archive](https://github.com/Seeridia/seer-authority-oss/releases/tag/v0.1.0). Verify `SHA256SUMS` and follow the [archive instructions](https://authority-docs.seeridia.top/en/self-host/) to load the web and jobs images.

Start with [the operator guide](docs/self-host.md). The Compose setup binds TLS listeners on loopback. Supply your own HTTPS origin, certificates, SMTP credentials and private access controls before use. Follow the one-time first administrator procedure. There is no default administrator or universal password.

In the operator console, create a client per environment. Grant only the necessary scopes, register the exact callback URL, deliver credentials out of band and explicitly enable the client. The issuer is the configured HTTPS origin followed by `/api/auth`. Read its discovery document at `/api/auth/.well-known/openid-configuration`. Standard web clients use authorization code with S256 PKCE, state and nonce. The [Spring Security sample](examples/standard-oidc) uses standard middleware. The [SDKs](https://github.com/Seeridia/seer-sdk) support PostgreSQL or Redis sessions, Python, and optional [enhanced admission](docs/contracts/access.openapi.yaml).

New accounts inherit the application’s default access decision. New clients start closed. Bind an access policy before sending users to the application. For same-page sign-in, build Authority from the current main branch and use SDK 0.2.0. The v0.1.0 images predate this feature. See the [integration notes](docs/architecture.md).

Applications decide who can perform administrative actions. Business authorization remains in the relying application. A registration-only policy cannot grant a privileged session. Enhanced admission requires the service identity and an online check. Keep private and public traffic separated. Never use a deployment's live credentials or database with the demos.

## Develop and verify

- `npm run verify` runs formatting, types, gateway, database, account, console and browser tests, ending with the SDK integration.
- `npm run test:standard` runs the standard client check with Maven and Java 21 after a build.
- `bash deploy/smoke.sh` uses an isolated non-root Linux Docker runner. No production controller is involved.
- [apps/docs](apps/docs) owns both language versions, local search and its own lockfile. Pull requests build and test the static site. Main publishes it through GitHub Pages.

The source tree is a public baseline for new deployments. Review existing deployments individually before importing data. Tag builds publish separate web and operations images, SBOMs and provenance. The repository has no production deploy step. See [support and migration notes](CHANGELOG.md), [contributing](CONTRIBUTING.md), [security](SECURITY.md) and [license](LICENSE).
