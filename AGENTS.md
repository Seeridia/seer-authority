# SEER Authority

This is the public source for the server, console, gateway, migrations, self-hosting and [shared docs](apps/docs/README.md). Hosted and self-hosted installations use the same Web and gateway image. Site-specific configuration stays with each deployment. Client libraries, CLI and MCP live in [seer-sdk](https://github.com/Seeridia/seer-sdk).

## Start in the right directory

- Check `git status -sb` and the staged diff. Preserve unrelated work. The repository name was reused. Before pushing, verify the destination is public `Seeridia/seer-authority` and the local history shares a base with its current `main`. Stop on a mismatch.
- Follow [CONTRIBUTING.md](CONTRIBUTING.md) and [.node-version](.node-version). Install the server with `npm ci --ignore-scripts` at the root. In `apps/docs`, use its own lockfile with `npm ci --ignore-scripts --workspaces=false`.
- Leave `NEXT_PUBLIC_CONSOLE_URL` unset unless the address is meant to appear in the public static export. Use disposable databases, synthetic identities and reserved example domains. Keep deployment details, private design links, tokens and personal data out of examples, logs and commits. Follow [SECURITY.md](SECURITY.md) for private reports.

## Preserve user-facing behavior

- Follow the [access model](docs/architecture.md). Authority verifies identity and decides admission per application. The application controls its own operations. First-time external sign-ins create an account with an editable generated username and no password. Never link accounts by email. Registration grants no administrative role.
- Preserve policy order, default deny for unbound apps and saved regression cases. Show affected apps before editing shared rules. Check both default and restricted client registration when shared rules change. Preserve existing data and append migrations under [drizzle](drizzle).
- Use the approved frames, shared components and semantic colors. Keep the eight SVG themes, portrait and landscape compositions, logo and controls in sync. Match skeletons to the loaded layout. For embedded sign-in, mount one SDK surface and keep credentials in the issuer frame.
- After confirmation, ask for verification only when required. Respect enrolled methods, user preference and platform defaults. Offer eligible one-time passwords or security keys. Reveal token values only at creation. For MCP, provide local configuration and a secret-free agent prompt.

## Keep contracts and guides aligned

1. For management changes, edit the handlers and [OpenAPI source](src/server/management/openapi.ts). Run `npm run management:contract -- --write`, review the [generated contract](docs/contracts/management.openapi.json) and run `npm run management:contract`. Share the reviewed revision with SDK maintainers. Update affected fixtures and [translated examples](apps/docs/lib/management-copy.ts).
2. Update [Chinese](apps/docs/content/zh) and [English](apps/docs/content/en) together. Lead with the task, a working example, the result and a recovery step. Use Blog as the sample app. Link short console help to the guide. Use paths such as `/sdk` in MDX so the renderer can add the locale and site prefix.
3. Before recommending a new SDK, verify the exact tag, registry installs and minimum compatible server. Align [console commands](src/lib/sdk-version.ts) with [docs versions](apps/docs/lib/navigation.ts). In `apps/docs`, point `SEER_SDK_DIR` at the SDK checkout with all referenced tags. Run `node scripts/sdk-reference.mjs --write`, review [the snapshot](apps/docs/lib/sdk-contract.json), then run `node scripts/sdk-reference.mjs`. Preserve links to older versions.

## Choose the smallest useful local check

| Change | Check |
| --- | --- |
| Prose or agent instructions | Review the complete diff, links, commands and translations. Skip local builds for wording alone. |
| Logic or types | Reproduce the failure and rerun the affected case, e.g. `npx --no-install tsx --test tests/policy.test.ts`. Use `npm run typecheck` for shared types. |
| Authentication, admission, tokens or embedding | Check success and the relevant refusal, such as revocation or an unregistered origin. For changes spanning both repositories, use the [same-page lab](docs/architecture.md#same-page-integration-test). |
| UI or docs behavior | Check the affected flow on desktop and narrow screens, including loading, cancellation and denial where relevant. For the site, run `npm run build` once in `apps/docs`, then test both languages with a relevant case such as `npm test -- -g "management quickstart"`. |

Add a focused regression when coverage misses a failure. Expand for shared changes, unexplained failures or explicit requests. Reuse matching results. Keep [required checks](.github/workflows/verify.yml) intact and avoid repeating steps already covered by `npm run verify`.

## Distinguish publication from deployment

- Commit, push and release only within the authorized scope. Review staged files for secrets and sign commits. A push to `main` starts verification and the [Pages workflow](.github/workflows/pages.yml), including for docs-only changes. Check the workflow and affected live URLs.
- For a product release, match a new `vX.Y.Z` tag to `package.json` on the verified `main` commit. [Image publishing](.github/workflows/images.yml) builds the Web and jobs images, release manifest and offline bundle. [Verify provenance and checksums](docs/images.md) before updating install links. Never move a published tag. Report the release separately from any installation or production rollout.
