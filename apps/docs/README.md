# SEER Authority documentation

The [SEER Authority docs](https://authority-docs.seeridia.top/) are a Next.js static export using Fumadocs Core and MDX. Both languages, illustrations, fonts, licenses and the search index ship with the site. Build in the Authority checkout. The docs have their own dependencies and require no Authority secrets, database, SDK checkout or running backend.

## Local development

Run commands in `apps/docs` with Node.js 24 and npm. This directory owns its lockfile.

```sh
npm ci --ignore-scripts --workspaces=false
npm run dev
```

Open `http://127.0.0.1:3000/`. Leave `NEXT_PUBLIC_CONSOLE_URL` unset by default so the Console link opens the administration guide. Any value set at build time is included in the static export and visible to every reader. Only use a URL intended for public disclosure. Never include private admin addresses or credentials. Use `npm run typecheck` to check the route and component types.

## Static hosting

The public site is hosted at the origin root. Leave `NEXT_PUBLIC_BASE_PATH` unset for that build.

```sh
unset NEXT_PUBLIC_BASE_PATH
npm run build
npm run preview
```

Open `http://127.0.0.1:4360/`. Publish the **contents of `out/`** at the configured path, preserving `_next/`, `.nojekyll`, `search.json`, `licenses/` and directory indexes. The preview server binds to loopback and uses `PORT` if set.

Use `npm run build` for each export. After Next.js builds the site, `node ../../scripts/licenses.mjs docs` copies the repository `LICENSE` and `NOTICE` and assembles `out/licenses/THIRD-PARTY.txt` from this directory’s lockfile and installed packages, including both local fonts.

For a project subpath such as GitHub Pages, run `export NEXT_PUBLIC_BASE_PATH=/seer-authority` **before** the build and keep it set for preview and tests. Open `http://127.0.0.1:4360/seer-authority/`. Rebuild when the path changes. Do not add the prefix again under `out/`.

See [Next.js static exports](https://nextjs.org/docs/app/guides/static-exports), [basePath](https://nextjs.org/docs/app/api-reference/config/next-config-js/basePath) and [Fumadocs MDX for Next.js](https://www.fumadocs.dev/docs/mdx/next).

## Verify an export

Stop the preview first. Tests start a static server, follow both language trees, resolve links and search anchors, exercise the picker, clipboard, mobile menu and color scheme, and run automated accessibility checks. Use a locally installed Chrome or install Playwright Chromium.

```sh
PLAYWRIGHT_CHANNEL=chrome npm test
# Or
npx playwright install chromium
npm test
```

## Editing

- Add corresponding pages in `content/zh` and `content/en`. Keep the same slug in both directories. The default language is Chinese. English routes begin with `/en/`.
- Maintain navigation in `lib/navigation.ts`. Write internal MDX links as `[SDK](/sdk)`. The renderer supplies language and hosting prefixes.
- Keep reviewed framework combinations and snippets in `lib/examples.ts`. Never infer a passing pair from two packages. Confirm examples, versions, archive names and verification evidence before changing release claims.
- To switch the JavaScript install default for released versions, change `defaultPackageSource` in `lib/examples.ts` to `"npm"`, `"release"` or `"local"` and rebuild. This controls initial selection, reset and unknown source values in both languages. Shared guides keep an explicit `packages=` value. FastAPI uses the pinned PyPI package for all SDK versions.
- `app/search.json/route.ts` builds a local, bilingual index from the public documents and selected code identifiers. Use synthetic data only. Shared route links are built from enumerated choices.

## Management reference

The build reads [the management OpenAPI contract](../../docs/contracts/management.openapi.json) directly from this checkout. `lib/management.ts` uses the relative server prefix, operation IDs, scopes, parameters and JSON schemas for the bilingual reference, permission directory and search. `listApps` opens at `/management/api/`. Other operations use `/management/api/<operationId>/`. Prefix either route with `/en` for English.

When the contract changes, review `lib/management-copy.ts` for translations and synthetic examples. Keep private origins and token values out of all examples. Write requests must show a preview. Check the local management SDK and MCP tool names separately from the sign-in SDK versions. Rebuild and run `npm test` to compare both sets of exported pages with the contract.

## SDK reference and versions

The sidebar and mobile directory default to the SDK **0.5.0 prerelease**. Use `?version=0.4.1`, `?version=0.4.0`, `?version=0.3.0`, `?version=0.2.0`, `?version=0.1.4` or `?version=0.1.0` for earlier releases. Shared guides include the SDK version, package source and optional `mode=embedded`. The Authority release is versioned separately. The signed-off Blog demo and matrix test records retain their own 0.1.0 pins.

Open `/sdk/?version=0.5.0&package=management#packages` or search for an exact package spec such as `@seeridia/authority-management@0.5.0` or `seer-authority==0.5.0`. Pin the 11 npm packages and the Python distribution to the exact version. npm uses the `next` tag. If your registry lacks a package, install matching archives from the official GitHub Releases v0.5.0 tag. See `/releases/?version=0.5.0#selected-release` for checksum verification.

| SDK | Sign-in | Brand exports | CLI |
| --- | --- | --- | --- |
| 0.5.0 (prerelease) | Sign-in and sessions unchanged | Button kit and eight pairs of SVGs | Unified application registration with Authority v0.2.0 or later |
| 0.4.1 (prerelease) | Clarifies sign-in, sign-out and access messages only | Button kit and eight pairs of SVGs | Sign-in and management commands |
| 0.4.0 (prerelease) | Adds layout and theme options | Button kit and eight pairs of SVGs | Sign-in and management commands |
| 0.3.0 (prerelease) | Redirect, popup and embedded | Button kit and eight pairs of SVGs | Adds management commands and MCP configuration |
| 0.2.0 | Redirect, popup and embedded | Button kit and eight pairs of SVGs | Backend and frontend examples, embedded diagnostics |
| 0.1.4 | Redirect and popup | Button kit | Backend examples |
| 0.1.0 | Redirect and popup | None | Backend examples |

Upgrade SEER Authority to v0.2.0 or later before switching the management SDK, CLI and MCP to 0.5.0. Keep all three pinned to 0.4.1 for legacy management servers. See the [registration migration guide](content/en/management/sdk.mdx).

Quickstarts use popup until you opt into embedded sign-in. Authority v0.2.0 images support embedded sign-in with SDK 0.2.0 or later, a registered parent origin and one matching frame origin on the app backend. The historical Authority v0.1.0 images support redirect and popup only. Button, session and policy previews are local illustrations. They make no authentication calls.

The static build reads `lib/sdk-contract.json`. Wait for the SDK release and confirm its exact tag is available in `../../../seer-sdk` or `SEER_SDK_DIR` before regenerating the snapshot. Review the types, exports, CLI flags, package dependencies and management routes. The check compares SDK methods, paths and scopes with the management OpenAPI file.

```sh
git -C "${SEER_SDK_DIR:-../../../seer-sdk}" rev-parse --verify 'refs/tags/v0.5.0^{commit}'
node scripts/sdk-reference.mjs --write
git diff -- lib/sdk-contract.json
node scripts/sdk-reference.mjs
npm run typecheck
npm run build
npm test
```

The Pages workflow runs the check without `--write`. A missing tag fails verification. Verify archive contents and registry availability separately.

## Updating the interoperability matrix

“All listed pairs” includes the explicit matrix rows. “Integration guides” excludes protocol-only rows. Each row records the evidence for that particular example.

| Status | Scope |
| --- | --- |
| `lab` | Authority’s local Blog and Notes Playwright suite with a real issuer and simulated GitHub. The generic Node.js snippets have anonymous checks only. |
| `build` | Next.js and Nuxt production builds with two simulated sessions and temporary PostgreSQL. Only Next.js checks signed-in SSR HTML. |
| `simulated` | SDK browser tests in `tests/ui.test.mjs` and `tests/interop` using a synthetic issuer. |
| `anonymous` | Browser rendering, `200 anonymous` and `private, no-store` from `/auth/session`, plus `401` from `/api/me`. |
| `protocol` | Site HTTP contract only, without a paired guide. |

Spring Security has its own native OIDC page. It uses the Authority repository’s `test:standard` suite independently of the SDK matrix.

The site tests check static licenses, guide links, release facts, install commands and the interface at desktop and narrow widths. They do not run an identity provider, connect to a database or fetch SDK releases. Recheck archives and example behavior separately when updating versions.

## Updating artwork

Both local development and static builds copy the eight pairs of SVGs from `../../public/visuals`. Update the original files there. The generated files under `apps/docs/public/visuals` are ignored.

Framework marks in public/frameworks are from Simple Icons v13 (CC0), https://github.com/simple-icons/simple-icons. Trademarks belong to their owners.
