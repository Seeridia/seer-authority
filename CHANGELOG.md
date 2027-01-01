# Changes

## [0.4.0](https://github.com/Seeridia/seer-authority/releases/tag/v0.4.0) · Account and console redesign

- Update hosted and embedded sign-in, registration, recovery and verification across desktop and mobile. Administrators sign in through a dedicated private console.
- Show device activity, app permissions and logout delivery status in the account portal. A sign-out at Authority and an application's acknowledgement are tracked separately.
- Review application setup by environment, preview the impact of policy changes and run saved checks before publishing. Follow the console's SDK and MCP setup guides in the bilingual documentation.
- Upgrade from 0.3.0 with the matching Web and gateway image. No database migration, policy rewrite or SDK upgrade is required.

## [0.3.0](https://github.com/Seeridia/seer-authority/releases/tag/v0.3.0) · External sign-in connections

- Add Google and configurable OpenID Connect providers. Administrators test a connection before enabling it and can restrict it to selected applications. QQ remains reserved.
- Keep existing GitHub credentials, callback URLs and account bindings. Users can link another sign-in method after verifying their existing account. Matching emails never merge accounts.
- Back up and rehearse the upgrade before applying migration `0016` and the matching grants. Restart any unfinished external authorization after the upgrade.

## [0.2.1](https://github.com/Seeridia/seer-authority/releases/tag/v0.2.1) · Console setup

- Generate browser, backend and MCP setup instructions for SDK 0.5.0. The SDK guides and console now check the same recommended version.
- Keep SDK 0.4.1 pinned for older management servers. The update from 0.2.0 requires no database or policy changes.

## [0.2.0](https://github.com/Seeridia/seer-authority/releases/tag/v0.2.0) · Unified application registration

- Publish the management API contract used by the TypeScript and Python clients, CLI and MCP. Choose open or restricted application registration independently of user registration.
- Use separate sign-in frame origins for public and private applications. The web service and gateway use the same release image.
- Verify release provenance, image digests and migration history with the [release manifest](docs/images.md).

- Add application access policies, saved checks and a personal account portal. Newly registered applications start disabled.
- Support same-page sign-in with SDK 0.2.0 through a dedicated HTTPS origin.
- Use eight paired SVGs for responsive sign-in pages and provide bilingual integration guides.

## 0.1.0 · Public preview

Initial independent public baseline, Apache-2.0. The identity center includes passwordless GitHub enrollment, password and passkey sign-in, additional verification, device management, application consents and administration. Eight coordinated static themes support light and dark modes. The public deployment includes no predefined customers or access groups.

**Compatibility.** Target host protocol v1 and SDK 0.1.0. Register one client per environment. New clients are disabled until explicitly enabled. Existing integrations may use a deployment-specific manifest. The default application catalog is empty. Existing databases require a dedicated migration rehearsal including protected groups, historical privileges and revocations. A fresh public instance must never replace a production database.

**Release boundary.** The public web image and jobs image are paired by source commit and digest. Use an isolated database copy for migrations and test rollback before promotion. End-user onboarding, independent recovery exercises and formal OpenID certification are not represented by passing automated tests. See [operations](docs/self-host.md) and [security](SECURITY.md).
