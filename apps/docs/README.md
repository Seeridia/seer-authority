# SEER Authority documentation

This site is a standalone Next.js static export using Fumadocs Core and MDX. Both languages, the illustrations, fonts and search index ship with the site. Building requires no Authority secrets, database, SDK checkout or running backend.

## Local development

Run commands in `apps/docs` with Node.js 24 and npm. This directory owns its lockfile.

```sh
npm ci --ignore-scripts --workspaces=false
npm run dev
```

Open `http://127.0.0.1:3000/`. Use `npm run typecheck` to check the route and component types.

## Static hosting

For hosting at an origin root, leave `NEXT_PUBLIC_BASE_PATH` unset. For GitHub Pages, set the public path before building and keep it set for preview and tests.

```sh
export NEXT_PUBLIC_BASE_PATH=/seer-authority-oss
npm run build
npm run preview
```

Open `http://127.0.0.1:4360/seer-authority-oss/`. Publish the **contents of `out/`** at the configured path, preserving `_next/`, `.nojekyll`, `search.json` and directory indexes. The path is compiled into the export. Rebuild when it changes. Do not add the prefix again under `out/`. The preview server binds to loopback and uses `PORT` if set.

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
- Keep reviewed framework combinations and snippets in `lib/examples.ts`. Never infer a passing pair from two packages. Confirm examples, candidate versions, archive names and verification evidence before changing release claims.
- `app/search.json/route.ts` builds a local, bilingual index from the public documents and selected code identifiers. Use synthetic data only. Shared route links are built from enumerated choices.

## Updating the interoperability matrix

The `anonymous` level requires rendering the default client in a browser, checking that `GET /auth/session` returns `200`, `anonymous` and `private, no-store`, and checking that `GET /api/me` returns `401`. The `simulated` level adds separate SDK browser tests against a synthetic issuer. See `tests/interop/README.md` in the SDK checkout. A `protocol` row has no paired guide. None of these labels guarantees a login against a deployed Authority instance.

The site tests verify the published guide links and interface. They do not run an identity provider, connect to a database, or fetch SDK releases. Recheck candidate archives and example behavior separately when updating versions.
