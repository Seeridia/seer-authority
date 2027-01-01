import contracts from "./sdk-contract.json" with { type: "json" };
import { previewVersion, sdk, version as current, type PreviewVersion, type SdkVersion, type Lang } from "./navigation";

export const embeddedRequirement = {
  zh: "SEER Authority 从 v0.2.0 起支持同页登录，前后端均需 SDK 0.2.0 或更高版本。历史版 v0.1.0 镜像仅支持整页和弹窗登录。",
  en: "SEER Authority v0.2.0 and later support embedded sign-in with SDK 0.2.0 or later on the browser and backend. Historical v0.1.0 images support redirect and popup only.",
};

export const frontends = { browser: "JavaScript", react: "React", vue: "Vue", svelte: "Svelte" };
export const backends = {
  express: "Express 5", node: "Node.js", next: "Next.js", fastapi: "FastAPI",
  nuxt: "Nuxt 4", fastify: "Fastify 5", hono: "Hono 4",
};
type Front = keyof typeof frontends;
type Back = keyof typeof backends;

export type Pair = { front: Front; back: Back; status: "lab" | "build" | "simulated" | "anonymous" | "protocol" };
// Explicit rows only. A component and an adapter alone do not prove a pair works.
export const matrix: Pair[] = [
  { front: "react", back: "express", status: "simulated" },
  { front: "browser", back: "node", status: "lab" },
  { front: "react", back: "next", status: "build" },
  { front: "vue", back: "fastapi", status: "simulated" },
  { front: "vue", back: "nuxt", status: "build" },
  { front: "svelte", back: "fastify", status: "simulated" },
  { front: "browser", back: "hono", status: "simulated" },
  { front: "vue", back: "express", status: "simulated" },
  { front: "react", back: "fastapi", status: "anonymous" },
  { front: "svelte", back: "express", status: "protocol" },
];

// Versions used to render the preview snippets. These are not support ranges.
export const tested = {
  browser: "JavaScript", react: "React 19.3.1", vue: "Vue 3.5.48", svelte: "Svelte 5.63.0",
  node: "Node.js 24.24.0", express: "Express 5.3.0", next: "Next.js 16.5.3",
  nuxt: "Nuxt 4.7.1", hono: "Hono 4.13.28", fastify: "Fastify 5.12.10", fastapi: "FastAPI 0.168.5",
};

const sources = ["npm", "release", "local"] as const;
export type PackageSource = typeof sources[number];
export const defaultPackageSource: PackageSource = "npm";
export const packageSources = [defaultPackageSource, ...sources.filter((source) => source !== defaultPackageSource)];
export const previewNotice = {
  zh: "npm 使用 @next 标签。请固定版本号，确保各包版本一致。",
  en: "npm uses the @next tag. Pin all packages to the same version.",
};
export const pythonInstall = (version: SdkVersion = current) =>
  `python -m pip install 'seer-authority[fastapi]==${version}' uvicorn`;

export function previewPackages(version: PreviewVersion) {
  const preview = contracts[version];
  return [
    ...Object.entries(preview.packages).map(([id, pkg]) => ({ id, name: pkg.name, spec: pkg.name + "@" + version })),
    { id: "python", name: preview.python, spec: preview.python + "==" + version },
  ];
}

// Install the same-version dependency chain together, including when registries are still syncing.
export function previewInstall(id: string, source: "npm" | "release" = "npm", version: PreviewVersion = previewVersion) {
  const preview = contracts[version];
  const base = sdk + "/releases/download/v" + version;
  if (id === "python") return "python -m pip install " + (source === "npm" ? preview.python + "==" + version
    : base + "/" + preview.python.replaceAll("-", "_") + "-" + version + "-py3-none-any.whl");
  const pkg = preview.packages[id as keyof typeof preview.packages];
  const names = new Set<string>();
  function include(name: string) {
    if (names.has(name)) return;
    names.add(name);
    const dependency = Object.values(preview.packages).find(entry => entry.name === name);
    if (!dependency) throw new Error("Unknown SDK package " + name);
    for (const dep of dependency.dependencies) include(dep);
  }
  include(pkg.name);
  const args = Array.from(names, name => source === "npm" ? name + "@" + version
    : `${base}/${name.slice(1).replace("/", "-")}-${version}.tgz`);
  return (id === "cli" ? "npm install -D" : "npm install") + " --save-exact " + args.join(" \\\n  ");
}

export function install({ front, back }: Pair, source: PackageSource, enhanced = false, version: SdkVersion = current) {
  const packages = ["authority"];
  if (front !== "browser") packages.push("authority-" + front);
  if (back !== "fastapi") packages.push("authority-server");
  if (enhanced && back !== "fastapi") packages.push("authority-admission");
  if (back === "next" || back === "nuxt") packages.push("authority-" + back);
  const path = source === "release" ? sdk + "/releases/download/v" + version : "../seer-sdk/dist";
  const deps = {
    express: " express@5.3.0", fastify: " fastify@5.12.10", hono: " hono@4.13.28 @hono/node-server@2.2.0",
    node: "", next: "", nuxt: "", fastapi: "",
  };
  const args = packages.map((name) => source === "npm"
    ? `@seeridia/${name}@${version}`
    : `${path}/seeridia-${name}-${version}.tgz`);
  return "npm install --save-exact" + (back === "fastapi" ? "" : " pg@8.23.1") + deps[back] + " \\\n  " + args.join(source === "npm" ? " " : " \\\n  ");
}

type Part = [title: string, code: string];

export function guideMode(requested: string, version: SdkVersion) {
  if (requested === "redirect") return "redirect";
  return requested === "embedded" && contracts[version].embedded ? "embedded" : "";
}

export function frontend(front: Front, lang: Lang, back?: Back, version: SdkVersion = current, requestedMode = ""): Part {
  const api = contracts[version];
  const mode = guideMode(requestedMode, version) || "popup";
  const locale = lang === "zh" ? "zh-CN" : "en";
  const css = "import '@seeridia/authority/style.css'" + (api.brand ? "\nimport '@seeridia/authority/brand/button.css'" : "");
  const source = back === "next" ? "next/client" : front;
  switch (front) {
    case "browser":
      return ["sign-in.js", `import { createAuth, mountSignIn } from '@seeridia/authority'
${css}

const host = document.querySelector('#sign-in')
const client = createAuth()
const widget = mountSignIn(host, {
  client, mode: '${mode}', returnTo: '/articles', locale: '${locale}'
})
export function cleanup() {
  widget.dispose()
  client.dispose()
}`];
    case "react":
      return [back === "next" ? "app/articles/page.jsx" : "SignIn.jsx", `'use client'
import { SignInButton, UserMenu, useSession } from '@seeridia/authority-${source}'
${css}

export default function SignIn() {
  const { status } = useSession()
  if (status === 'authenticated') return <UserMenu locale="${locale}" />
  return <SignInButton mode="${mode}" returnTo="/articles" locale="${locale}" />
}`];
    case "vue":
      if (back === "nuxt") return ["app/pages/articles.vue", `<script setup>
${css}
const session = useSeerSession()
</script>

<template>
  <SeerUserMenu v-if="session.user" locale="${locale}" />
  <SeerSignInButton v-else mode="${mode}" return-to="/articles" locale="${locale}" />
</template>`];
      return ["SignIn.vue", `<script setup>
import { SignInButton, UserMenu, useSession } from '@seeridia/authority-vue'
${css}
const session = useSession()
</script>

<template>
  <UserMenu v-if="session.user" locale="${locale}" />
  <SignInButton v-else mode="${mode}" return-to="/articles" locale="${locale}" />
</template>`];
    case "svelte":
      return ["SignIn.svelte", `<script>
  import { SignInButton, UserMenu, useSession } from '@seeridia/authority-svelte'
  ${css.replaceAll("\n", "\n  ")}
  const session = useSession()
</script>

{#if $session.user}
  <UserMenu locale="${locale}" />
{:else}
  <SignInButton mode="${mode}" returnTo="/articles" locale="${locale}" />
{/if}`];
  }
}

const pool = `import { Pool } from 'pg'

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const store = createPostgresStore(pool)`;

const mapping = `
async function authorize({ issuer, subject }) {
  const result = await pool.query(
    'SELECT 1 FROM site_identity WHERE issuer = $1 AND subject = $2 AND active',
    [issuer, subject]
  )
  return result.rowCount === 1
}`;

const pythonMapping = `from contextlib import closing
from pathlib import Path
import sqlite3

def authorize(request, session):
    url = Path(os.environ["SITE_DB_PATH"]).resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(url, uri=True)) as db:
        rows = db.execute(
            "SELECT 1 FROM site_identity WHERE issuer = ? AND subject = ? AND active = 1",
            (session["issuer"], session["subject"]),
        ).fetchmany(2)
    return len(rows) == 1
`;

function configuration(enhanced: boolean) {
  if (!enhanced) return pool;
  return `import { readFileSync } from 'node:fs'
import { createAdmission } from '@seeridia/authority-admission'
${pool}

function admissionOptions() {
  return createAdmission({
    serviceOrigin: process.env.SEER_SERVICE_ORIGIN,
    serviceKey: process.env.SEER_SERVICE_KEY,
    cert: readFileSync(process.env.SEER_CERT_FILE),
    key: readFileSync(process.env.SEER_KEY_FILE),
    ca: readFileSync(process.env.SEER_CA_FILE)
  })
}`;
}

export function backend(back: Back, enhanced = false, existing = false): Part[] {
  const settings = ["store", "scopes: ['profile']"];
  if (existing) settings.push("authorize");
  if (enhanced) settings.push("admission: admissionOptions()");
  const config = configuration(enhanced) + (existing ? "\n" + mapping : "");
  const options = "{ " + settings.join(", ") + " }";
  const init = `import { createAuth, createPostgresStore } from '@seeridia/authority-server/${back}'
${config}
const auth = createAuth(${options})`;
  switch (back) {
    case "express":
      return [["server.mjs", `import express from 'express'
${init}

const app = express()
app.use('/auth', auth.router())
app.get('/api/me', auth.requireSession(), (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  res.json({ user: req.auth.user })
})
app.listen(4100, '127.0.0.1')`]];
    case "node":
      return [["server.mjs", `import { createServer } from 'node:http'
import { toRequest, sendResponse } from '@seeridia/authority-server/node'
${init}

const handle = auth.handler()
createServer(async (req, res) => {
  if (req.url?.startsWith('/auth/')) return handle(req, res)
  if (req.method !== 'GET' || req.url !== '/api/me') {
    res.writeHead(404).end()
    return
  }
  const result = await auth.guard(toRequest(req, auth.appUrl))
  if (result instanceof Response) return sendResponse(res, result)
  return sendResponse(res, Response.json({ user: result.user }, {
    headers: { 'Cache-Control': 'private, no-store' }
  }))
}).listen(4100, '127.0.0.1')`]];
    case "fastify":
      return [["server.mjs", `import Fastify from 'fastify'
${init}

const app = Fastify()
await app.register(auth.plugin())
app.get('/api/me', { preHandler: auth.requireSession() }, (req, reply) => {
  reply.header('Cache-Control', 'private, no-store')
  return { user: req.auth.user }
})
await app.listen({ port: 4100, host: '127.0.0.1' })`]];
    case "hono":
      return [["server.mjs", `import { Hono } from 'hono'
import { serve } from '@hono/node-server'
${init}

const app = new Hono()
app.all('/auth/*', c => {
  const url = new URL(c.req.url)
  const target = auth.appUrl + url.pathname + url.search
  return auth.handle(new Request(target, c.req.raw))
})
app.get('/api/me', auth.requireSession(), c => {
  c.header('Cache-Control', 'private, no-store')
  return c.json({ user: c.get('auth').user })
})
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 4100 })`]];
    case "next":
      return [
        ["lib/auth.js", `import { createAuth, createPostgresStore } from '@seeridia/authority-next/server'
${config}
export const auth = createAuth(() => (${options}))`],
        ["app/auth/[...seer]/route.js", `import { auth } from '../../../lib/auth'
export const runtime = 'nodejs'
export const { GET, POST } = auth.handlers`],
        ["app/api/me/route.js", `import { auth } from '../../../lib/auth'

export async function GET(request) {
  const session = await auth.guard(request)
  if (session instanceof Response) return session
  return Response.json({ user: session.user }, {
    headers: { 'Cache-Control': 'private, no-store' }
  })
}`],
      ];
    case "nuxt":
      return [
        ["nuxt.config.ts", `export default defineNuxtConfig({
  modules: ['@seeridia/authority-nuxt']
})`],
        ["server/utils/auth.js", `import { createAuth, createPostgresStore } from '@seeridia/authority-nuxt/server'
${config}
export const auth = createAuth(() => (${options}))`],
        ["server/routes/auth/[...seer].ts", `import { auth } from '../../utils/auth'
export default auth.handler`],
        ["server/api/me.get.ts", `import { auth } from '../utils/auth'
export default defineEventHandler(async (event) => {
  const session = await auth.guard(event)
  if (session instanceof Response) return session
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return { user: session.user }
})`],
      ];
    case "fastapi":
      return [["app.py", `import os
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from seer_authority import create_auth, SQLiteStore
${existing ? pythonMapping : ""}
auth = create_auth(
    store=SQLiteStore(os.environ["SEER_SQLITE_PATH"]),
    scopes=["profile"],${existing ? "\n    authorize=authorize," : ""}
)
app = FastAPI()
auth.install(app)

@app.get("/api/me")
async def me(request: Request):
    session = await auth.require_session(request)
    return JSONResponse(
        {"user": session["user"]},
        headers={"Cache-Control": "private, no-store"},
    )`]];
  }
}
