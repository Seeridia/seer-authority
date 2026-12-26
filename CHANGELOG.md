# Changes

## Main branch

- Add application access policies, saved checks and a personal account portal. Newly registered applications start disabled.
- Support same-page sign-in with SDK 0.2.0 through a dedicated HTTPS origin.
- Use eight paired SVGs for responsive sign-in pages and provide bilingual integration guides.

## 0.1.0 · Public preview

Initial independent public baseline, Apache-2.0. The identity center includes passwordless GitHub enrollment, password and passkey sign-in, additional verification, device management, application consents and administration. Eight coordinated static themes support light and dark modes. The public deployment includes no predefined customers or access groups.

**Compatibility.** Target host protocol v1 and SDK 0.1.0. Register one client per environment. New clients are disabled until explicitly enabled. Existing integrations may use a deployment-specific manifest. The default application catalog is empty. Existing databases require a dedicated migration rehearsal including protected groups, historical privileges and revocations. A fresh public instance must never replace a production database.

**Release boundary.** The public web image and jobs image are paired by source commit and digest. Use an isolated database copy for migrations and test rollback before promotion. End-user onboarding, independent recovery exercises and formal OpenID certification are not represented by passing automated tests. See [operations](docs/self-host.md) and [security](SECURITY.md).
