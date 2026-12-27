import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = new URL("../../", import.meta.url);
const load = (path: string) => readFile(new URL(path, root));
const security = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
function send(type: string, body: Uint8Array | string) {
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: { ...security, "content-type": type },
  });
}
const html = (body: string) => send("text/html; charset=utf-8", body);
const css = (body: string) => send("text/css; charset=utf-8", body);
const js = (body: string) => send("text/javascript; charset=utf-8", body);

async function bundle(entry: "element" | "article") {
  const result = await build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [`adapters/blog/${entry}.tsx`],
    define: { "process.env.NODE_ENV": '"production"' },
    bundle: true,
    minify: true,
    write: false,
    platform: "browser",
    target: "es2022",
    format: "esm",
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error("Missing browser bundle");
  return output.text;
}

// Compile once at startup for the isolated lab. The same entry points can be
// prebuilt with the embedding site's existing frontend tooling.
export async function embedAssets() {
  const [entry, style, flower, github] = await Promise.all([
    bundle("element"),
    load("adapters/blog/login.css"),
    load("public/visuals/flower.svg"),
    load("public/visuals/github.svg"),
  ]);
  return function assets(path: string) {
    switch (path) {
      case "/embed/login.js":
        return js(entry);
      case "/embed/login.css":
        return css(style.toString());
      case "/embed/flower.svg":
        return send("image/svg+xml", flower);
      case "/embed/github.svg":
        return send("image/svg+xml", github);
      case "/embed/close.js":
        return js("window.close()");
      case "/embed/complete":
        return html(
          '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>返回网站</title><p>请返回原页面查看登录结果。可以关闭此窗口。</p><script src="/embed/close.js"></script></html>',
        );
      default:
        return null;
    }
  };
}

export async function blogAssets(frameOrigin?: string) {
  if (
    frameOrigin &&
    (new URL(frameOrigin).origin !== frameOrigin ||
      !frameOrigin.startsWith("https://") ||
      /[*,;]/.test(frameOrigin))
  )
    throw new Error("Invalid frame origin");
  const [widget, entry, style, theme, cover] = await Promise.all([
    embedAssets(),
    bundle("article"),
    load("adapters/blog/article.css"),
    load("src/app/visuals.css"),
    load("public/visuals/b-wide.svg"),
  ]);
  const files = new Map<string, string>();
  const fonts = await Promise.all(
    ["google-sans-flex", "noto-sans-sc", "geist-mono"].map(async (family) => {
      const base = `node_modules/@fontsource-variable/${family}/`;
      const source = (await load(`${base}wght.css`)).toString();
      return source.replace(/\.\/files\/([\w-]+\.woff2)/g, (_, filename: string) => {
        const path = `/embed/fonts/${filename}`;
        files.set(path, `${base}files/${filename}`);
        return path;
      });
    }),
  );
  return async function assets(req: Request) {
    if (req.method !== "GET") return null;
    const path = new URL(req.url).pathname;
    const font = files.get(path);
    if (font) return send("font/woff2", await load(font));
    if (path === "/embed/site.css")
      return css([theme.toString(), ...fonts, style.toString()].join("\n"));
    if (path === "/embed/article.js") return js(entry);
    if (path === "/visuals/a-wide.svg" && frameOrigin)
      return send("image/svg+xml", await load("public/visuals/a-wide.svg"));
    if (path === "/visuals/b-wide.svg") return send("image/svg+xml", cover);
    if (!["/", "/discussion", "/button"].includes(path)) return widget(path);
    const compact = path === "/button",
      dark = path === "/discussion";
    const page =
      html(`<!doctype html><html lang="zh-CN"${frameOrigin ? ` data-embedded data-frame-origin="${frameOrigin}"` : ""} data-visual="${frameOrigin ? "a" : dark ? "g" : compact ? "a" : "b"}" class="${dark ? "dark" : ""}">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${frameOrigin ? "一组花瓣的八种变化" : "把春天画进一张封面"} · Blog</title>
    <link rel="stylesheet" href="/embed/login.css">
    <link rel="stylesheet" href="/embed/site.css"></head>
    <body>${compact ? '<main class="single"><h1>登录 Blog</h1><seer-login target="button" variant="button"></seer-login><a href="/">返回文章</a></main><script type="module" src="/embed/login.js"></script>' : '<div id="app"></div><script type="module" src="/embed/article.js"></script>'}
    <noscript>请启用 JavaScript 以使用站内登录。</noscript></body></html>`);
    if (frameOrigin)
      page.headers.set(
        "content-security-policy",
        `${security["content-security-policy"]}; frame-src 'self' ${frameOrigin}`,
      );
    return page;
  };
}
