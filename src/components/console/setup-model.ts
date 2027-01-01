import { type Application, type Book, effective } from "@/lib/policy";
import { currentSdkVersion } from "@/lib/sdk-version";
import { exactCallback } from "@/server/admin/client-input";
import { deliveryStatus } from "./application-model";
import type { Admin, Client } from "./model";
import { hasAccessPath } from "./policy-draft";

export const stages = {
  method: "接入方式",
  connect: "凭据与配置",
  access: "访问策略",
  check: "检查接入",
} as const;

export const modes = {
  redirect: ["托管登录", "跳转到 SEER 登录，再返回应用。"],
  embedded: ["同页登录", "在当前页面登录，需登记允许嵌入的来源。"],
  oidc: ["标准 OIDC", "使用应用已有的 OIDC 客户端。"],
  gateway: ["访问网关", "由网关登录并逐次检查请求。"],
} as const;
export const fronts = { react: "React", vue: "Vue", svelte: "Svelte", browser: "JavaScript" };
export const backs = {
  express: "Express",
  fastify: "Fastify",
  hono: "Hono",
  fastapi: "FastAPI",
  next: "Next.js",
  nuxt: "Nuxt",
};

export type Stage = keyof typeof stages;
export type SetupChoices = {
  step: Stage;
  mode: keyof typeof modes;
  front: keyof typeof fronts;
  back: keyof typeof backs;
  version: string;
  layout: "full" | "compact" | "borderless";
  theme: "light" | "dark";
  locale: "zh-CN" | "en";
};
export type SetupCopy = { framework: boolean; appearance: boolean };
export const sdkVersions = [currentSdkVersion, "0.3.0"] as const;
export const usesSdk = (mode: SetupChoices["mode"]) => mode === "embedded" || mode === "redirect";
type Query = Pick<URLSearchParams, "get">;
function option<T extends string>(
  query: Query,
  name: string,
  options: readonly T[],
  fallback: T,
): T {
  return options.find((x) => x === query.get(name)) ?? fallback;
}
export function readSetup(query: Query, embedded = false): SetupChoices {
  const front = option(query, "front", Object.keys(fronts) as (keyof typeof fronts)[], "react");
  const back = option(query, "back", Object.keys(backs) as (keyof typeof backs)[], "express");
  return {
    step: option(query, "step", Object.keys(stages) as Stage[], "method"),
    mode: option(
      query,
      "mode",
      Object.keys(modes) as (keyof typeof modes)[],
      embedded ? "embedded" : "redirect",
    ),
    front,
    back: compatible(front, back) ? back : "express",
    version: option(query, "version", sdkVersions, currentSdkVersion),
    layout: option(query, "layout", ["full", "compact", "borderless"], "compact"),
    theme: option(query, "theme", ["light", "dark"], "light"),
    locale: option(query, "locale", ["zh-CN", "en"], "zh-CN"),
  };
}
// Copy wizard choices only. The destination owns its progress and its registered settings.
export function copySetupChoices(source: SetupChoices, target: SetupChoices, copy: SetupCopy) {
  const { mode, front, back, version, layout, theme, locale } = source;
  const sdk = usesSdk(mode);
  return {
    ...target,
    mode,
    ...(sdk && copy.framework && { front, back, version }),
    ...(sdk && copy.appearance && { layout, theme, locale }),
  };
}
export function compatible(front: SetupChoices["front"], back: SetupChoices["back"]) {
  return (back !== "next" || front === "react") && (back !== "nuxt" || front === "vue");
}

// Only the registered client ID and enumerated preferences cross page boundaries.
function preferences(choices: SetupChoices) {
  return readSetup(new URLSearchParams(choices));
}
export function setupPath(id: string, choices?: SetupChoices) {
  return `/admin/setup?${new URLSearchParams({ app: id, ...(choices && preferences(choices)) })}`;
}
export function stepPath(id: string, choices: SetupChoices, step: Stage) {
  return setupPath(id, { ...choices, step });
}

// Each environment has its own client ID. Keep only allowlisted preferences for this tab.
type Owner = Pick<Admin, "userId" | "expiresAt">;
function progressKey(owner: Owner, id: string) {
  return `seer.setup.${owner.userId}.${owner.expiresAt}.${id}`;
}
export function rememberSetup(owner: Owner, id: string, choices: SetupChoices): boolean {
  try {
    sessionStorage.setItem(
      progressKey(owner, id),
      new URLSearchParams(preferences(choices)).toString(),
    );
    return true;
  } catch {
    return false;
  }
}
export function resumeSetup(owner: Owner, id: string) {
  try {
    const saved = sessionStorage.getItem(progressKey(owner, id));
    if (saved) return readSetup(new URLSearchParams(saved));
  } catch {
    // The caller can start with this client's registered defaults.
  }
}

export function settingsPath(id: string, tab: string, choices: SetupChoices) {
  return (
    "/admin/clients/" +
    encodeURIComponent(id) +
    "?" +
    new URLSearchParams({ tab, from: "setup", ...preferences(choices) })
  );
}
// Only rows that render Steps in apps/docs/components/guides.tsx. The console
// image excludes apps/docs, so tests compare these with the published matrix.
const guidedPairs = new Set([
  "react-express",
  "react-next",
  "vue-fastapi",
  "vue-nuxt",
  "svelte-fastify",
  "browser-hono",
  "vue-express",
  "react-fastapi",
]);
export const docs = "https://authority-docs.seeridia.top/";
export const admissionGuide = `${docs}reference/`;

export function hasSdkGuide({ front, back, mode }: SetupChoices) {
  return usesSdk(mode) && guidedPairs.has(`${front}-${back}`);
}
export function setupGuide({ front, back, mode, version }: SetupChoices, managed = false) {
  if (mode === "oidc" || mode === "gateway")
    return { href: `${docs}oidc/`, label: "OIDC 接入文档" };
  const pair = `${front}-${back}`;
  const q = new URLSearchParams({ version });
  if (!guidedPairs.has(pair)) {
    return { href: `${docs}reference/?${q}`, label: "站内协议参考（暂无此组合教程）" };
  }
  q.set("pair", pair);
  q.set("mode", mode);
  if (managed && back !== "fastapi") q.set("access", "enhanced");
  const note = !managed ? "" : back === "fastapi" ? "（仅基础登录，不含严格复核）" : "（增强准入）";
  return {
    href: `${docs}quickstarts/?${q}`,
    label: `${fronts[front]} + ${backs[back]} 接入文档${note}`,
  };
}

function sdkCallbacks(app: Application) {
  return app.redirects
    .filter(exactCallback)
    .map((uri) => new URL(uri))
    .filter((url) => url.pathname === "/auth/callback");
}

export function sdkOrigin(app: Application, frame?: string, origins?: readonly string[]) {
  const host = frame && URL.parse(frame)?.hostname;
  const possible = sdkCallbacks(app).filter((url) => url.hostname !== host);
  const allowed = possible.filter((url) => origins?.includes(url.origin));
  const matches = allowed.length ? allowed : possible;
  // Don't choose an arbitrary deployment when several callbacks still fit.
  return matches.length === 1 ? matches[0]?.origin : undefined;
}

function configurationIssue(app: Application, item: Client, sdk: boolean, callbacks: URL[]) {
  if (
    !item.configured ||
    app.enabled !== item.enabled ||
    app.id !== item.id ||
    app.managed !== (item.purpose === "admin") ||
    app.redirects.length !== item.redirectUris.length ||
    app.redirects.some((uri) => !item.redirectUris.includes(uri))
  )
    return "登记信息不一致，请刷新并核对客户端配置。";
  if (!app.redirects.length) return "尚未登记回调地址。";
  if (!app.redirects.every(exactCallback)) return "请核对已登记的 HTTPS 回调地址。";
  if (sdk && !callbacks.length) return "SDK 使用 /auth/callback。请核对回调地址或选择标准 OIDC。";

  // A disabled client or missing service credential also makes the app
  // unavailable. Neither is a callback error.
  if (item.credentialIssue || (item.managed && item.delivery === "external")) return;
  if (app.enabled && app.unavailable) return app.unavailable;
  if (item.delivery === "pending") return;
  if (!item.canEnable) return app.unavailable || "请核对客户端协议和服务凭据。";
}

function embeddingIssue(callbacks: URL[], origins: string[], frame?: string) {
  if (!frame) return "缺少同页登录入口，请联系平台管理员配置。";
  const entry = URL.parse(frame);
  if (
    entry?.protocol !== "https:" ||
    entry.origin !== frame ||
    entry.hostname.includes("*") ||
    entry.hostname.endsWith(".")
  )
    return "同页登录入口须使用独立的 HTTPS 来源。";
  const allowed = callbacks.filter((url) => origins.includes(url.origin));
  if (!allowed.length) return "请允许 /auth/callback 所在的来源嵌入登录。";
  if (allowed.every((url) => url.hostname === entry.hostname))
    return "同页登录入口与回调地址必须使用不同主机，仅更换端口无效。";
}

export function setupChecks(
  book: Book,
  app: Application,
  item: Client,
  mode: SetupChoices["mode"],
  frame?: string,
) {
  const b = effective(book, app);
  const callbacks = sdkCallbacks(app);
  const sdk = usesSdk(mode);
  const credential = deliveryStatus(item).issue;
  const config = configurationIssue(app, item, sdk, callbacks);
  const embed = mode === "embedded" ? embeddingIssue(callbacks, b.origins, frame) : undefined;
  const access = hasAccessPath(book, app)
    ? undefined
    : !b.order.length
      ? "尚未配置允许条件，当前拒绝所有访问。请先发布访问策略。"
      : "未找到可生效的允许条件，请核对规则顺序和排除范围。";
  return { credential, config, embed, access };
}

// Keep emergency suspension available even when delivery or admission is incomplete.
export function canToggle(item: Client, issues: ReturnType<typeof setupChecks>) {
  return (
    item.enabled ||
    (item.canEnable && !item.requiresReadback && !Object.values(issues).some(Boolean))
  );
}

const dependencies = {
  express: " express@5.3.0",
  fastify: " fastify@5.12.10",
  hono: " hono@4.13.28 @hono/node-server@2.2.0",
  next: "",
  nuxt: "",
  fastapi: "",
};

function install({ front, back, version }: SetupChoices, enhanced: boolean) {
  const packages = ["authority"];
  if (front !== "browser") packages.push(`authority-${front}`);
  if (back !== "fastapi") packages.push("authority-server");
  if (enhanced) packages.push("authority-admission");
  if (back === "next" || back === "nuxt") packages.push(`authority-${back}`);
  const deps = (back === "fastapi" ? "" : " pg@8.23.1") + dependencies[back];
  return (
    "npm install --save-exact" +
    deps +
    " \\\n  " +
    packages.map((p) => `@seeridia/${p}@${version}`).join(" ")
  );
}

// Keep the default openid scope. The quickstarts also request profile, which
// isn't part of a new registration unless the administrator explicitly adds it.
const admission = `import { readFileSync } from 'node:fs'
import { createAdmission } from '@seeridia/authority-admission'
`;
const admissionOptions = `
function admissionOptions() {
  return createAdmission({
    serviceOrigin: process.env.SEER_SERVICE_ORIGIN,
    serviceKey: process.env.SEER_SERVICE_KEY,
    cert: readFileSync(process.env.SEER_CERT_FILE),
    key: readFileSync(process.env.SEER_KEY_FILE),
    ca: readFileSync(process.env.SEER_CA_FILE)
  })
}
`;

function backend(back: SetupChoices["back"], managed: boolean) {
  if (back === "fastapi") {
    if (managed) return;
    return `import os
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from seer_authority import create_auth, SQLiteStore

auth = create_auth(
    store=SQLiteStore(os.environ["SEER_SQLITE_PATH"]),
)
app = FastAPI()
auth.install(app)

@app.get("/api/me")
async def me(request: Request):
    session = await auth.require_session(request)
    return JSONResponse(
        {"user": session["user"]},
        headers={"Cache-Control": "private, no-store"},
    )`;
  }
  // Next and Nuxt require several files. Link to their complete, versioned routes.
  if (back === "next" || back === "nuxt") return;
  const init = `import { createAuth, createPostgresStore } from '@seeridia/authority-server/${back}'
${managed ? admission : ""}import { Pool } from 'pg'

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const store = createPostgresStore(pool)
${managed ? admissionOptions : ""}const auth = createAuth({ store${managed ? ", admission: admissionOptions()" : ""} })`;
  switch (back) {
    case "express":
      return `import express from 'express'
${init}

const app = express()
app.use('/auth', auth.router())
app.get('/api/me', auth.requireSession(), (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  res.json({ user: req.auth.user })
})
app.listen(4100, '127.0.0.1')`;
    case "fastify":
      return `import Fastify from 'fastify'
${init}

const app = Fastify()
await app.register(auth.plugin())
app.get('/api/me', { preHandler: auth.requireSession() }, (req, reply) => {
  reply.header('Cache-Control', 'private, no-store')
  return { user: req.auth.user }
})
await app.listen({ port: 4100, host: '127.0.0.1' })`;
    case "hono":
      return `import { Hono } from 'hono'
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
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 4100 })`;
  }
}

function frontend({ front, mode, locale, layout, theme, version }: SetupChoices) {
  const options =
    version === currentSdkVersion ? { mode, locale, layout, theme } : { mode, locale };
  const props = Object.entries(options)
    .map(([k, v]) => `${k}="${v}"`)
    .join(" ");
  const css =
    "import '@seeridia/authority/style.css'\nimport '@seeridia/authority/brand/button.css'";
  switch (front) {
    case "react":
      return `'use client'
import { SignInCard, UserMenu, useSession } from '@seeridia/authority-react'
${css}

export default function Login() {
  const { status } = useSession()
  if (status === 'authenticated') return <UserMenu locale="${locale}" />
  return <SignInCard ${props} />
}`;
    case "vue":
      return `<script setup>
import { SignInCard, UserMenu, useSession } from '@seeridia/authority-vue'
${css}
const session = useSession()
</script>

<template>
  <UserMenu v-if="session.user" locale="${locale}" />
  <SignInCard v-else ${props} />
</template>`;
    case "svelte":
      return `<script>
  import { SignInCard, UserMenu, useSession } from '@seeridia/authority-svelte'
  ${css.replaceAll("\n", "\n  ")}
  const session = useSession()
</script>

{#if $session.user}
  <UserMenu locale="${locale}" />
{:else}
  <SignInCard ${props} />
{/if}`;
    case "browser":
      return `import { mountSignIn } from '@seeridia/authority'
${css}

const host = document.querySelector('#sign-in')
const widget = mountSignIn(host, ${JSON.stringify(options, null, 2)})
export function cleanup() {
  widget.dispose()
}`;
  }
}

export function sdkExample(
  choices: SetupChoices,
  app: Application,
  issuer: string,
  frame?: string,
  origins?: readonly string[],
) {
  if (!hasSdkGuide(choices)) return;
  const { mode, back, version } = choices;
  const embedded = mode === "embedded";
  const origin = embedded ? sdkOrigin(app, frame, origins) : sdkOrigin(app);
  const python = back === "fastapi";
  const enhanced = app.managed && !python;
  const server = backend(back, app.managed);
  const environment = [
    `SEER_ISSUER=${issuer}`,
    `SEER_APP_URL=${origin ?? ""}`,
    `SEER_CLIENT_ID=${app.id}`,
    "SEER_CLIENT_SECRET=",
    ...(embedded ? [`SEER_FRAME_ORIGIN=${frame ?? ""}`] : []),
    ...(python
      ? ["SEER_SQLITE_PATH=/var/lib/example/sessions.sqlite"]
      : ["NODE_ENV=production", "DATABASE_URL="]),
    ...(enhanced
      ? [
          "SEER_SERVICE_ORIGIN=",
          "SEER_SERVICE_KEY=",
          "SEER_CERT_FILE=/run/secrets/client.crt",
          "SEER_KEY_FILE=/run/secrets/client.key",
          "SEER_CA_FILE=/run/secrets/service.ca",
        ]
      : []),
  ].join("\n");
  return {
    install: install(choices, enhanced),
    pip: python ? `python -m pip install 'seer-authority[fastapi]==${version}' uvicorn` : undefined,
    origin,
    environment,
    server,
    component: server && frontend(choices),
  };
}
