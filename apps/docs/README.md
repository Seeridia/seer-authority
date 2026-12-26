# SEER Authority documentation

The [SEER Authority docs](https://authority-docs.seeridia.top/) are a Next.js static export using Fumadocs Core and MDX. Both languages, illustrations, fonts, licenses and the search index ship with the site. Build in the Authority checkout. The docs have their own dependencies and require no Authority secrets, database, SDK checkout or running backend.

## Local development

Run commands in `apps/docs` with Node.js 24 and npm. This directory owns its lockfile.

```sh
npm ci --ignore-scripts --workspaces=false
npm run dev
```

Open `http://127.0.0.1:3000/`. Use `npm run typecheck` to check the route and component types.

## Static hosting

The public site is hosted at the origin root. Leave `NEXT_PUBLIC_BASE_PATH` unset for that build.

```sh
unset NEXT_PUBLIC_BASE_PATH
npm run build
npm run preview
```

Open `http://127.0.0.1:4360/`. Publish the **contents of `out/`** at the configured path, preserving `_next/`, `.nojekyll`, `search.json`, `licenses/` and directory indexes. The preview server binds to loopback and uses `PORT` if set.

Use `npm run build` for each export. After Next.js builds the site, `node ../../scripts/licenses.mjs docs` copies the repository `LICENSE` and `NOTICE` and assembles `out/licenses/THIRD-PARTY.txt` from this directory’s lockfile and installed packages, including both local fonts.

For a project subpath such as GitHub Pages, run `export NEXT_PUBLIC_BASE_PATH=/seer-authority-oss` **before** the build and keep it set for preview and tests. Open `http://127.0.0.1:4360/seer-authority-oss/`. Rebuild when the path changes. Do not add the prefix again under `out/`.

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
- To switch the JavaScript install default, change only `defaultPackageSource` in `lib/examples.ts` to `"npm"`, `"release"` or `"local"` and rebuild. This controls initial selection, reset and unknown source values in both languages. Shared guides keep an explicit `packages=` value. FastAPI uses the pinned PyPI package independently.
- `app/search.json/route.ts` builds a local, bilingual index from the public documents and selected code identifiers. Use synthetic data only. Shared route links are built from enumerated choices.

## Updating the interoperability matrix

“All listed pairs” includes the explicit matrix rows. “Preview guides” excludes protocol-only rows. A preview describes distribution maturity. Each row records the evidence for that particular example.

| Status | Scope |
| --- | --- |
| `lab` | Authority’s local Blog and Notes Playwright suite with a real issuer and simulated GitHub. The generic Node.js snippets have anonymous checks only. |
| `build` | Next.js and Nuxt production builds with two simulated sessions and temporary PostgreSQL. Only Next.js checks signed-in SSR HTML. |
| `simulated` | SDK browser tests in `tests/ui.test.mjs` and `tests/interop` using a synthetic issuer. |
| `anonymous` | Browser rendering, `200 anonymous` and `private, no-store` from `/auth/session`, plus `401` from `/api/me`. |
| `protocol` | Site HTTP contract only, without a paired guide. |

Spring Security has its own native OIDC page. It uses the Authority repository’s `test:standard` suite independently of the SDK matrix.

The site tests check static licenses, guide links, release facts, install commands and the interface at desktop and narrow widths. They do not run an identity provider, connect to a database or fetch SDK releases. Recheck archives and example behavior separately when updating versions.
