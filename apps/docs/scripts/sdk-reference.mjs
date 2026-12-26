// Run from apps/docs with a local, tagged SDK checkout. No network or working tree reads.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { sdkVersions } from "../lib/navigation.ts";

const checkout = process.env.SEER_SDK_DIR || "../../../seer-sdk";
const output = new URL("../lib/sdk-contract.json", import.meta.url);
const read = (version, file) => execFileSync("git", ["-C", checkout, "show", "refs/tags/v" + version + ":" + file], { encoding: "utf8" });

function declaration(source, name) {
  const match = new RegExp("^export (?:type|interface|const) " + name + "\\b");
  const block = source.split(/\n(?=export )/).find(line => match.test(line));
  assert(block, "Missing type " + name);
  return block.trim();
}

function reference(version) {
  const source = file => read(version, file);
  const manifests = {};
  for (const pkg of ["browser", "react", "vue", "svelte", "server", "admission", "next", "nuxt", "cli"]) {
    const manifest = JSON.parse(source("packages/" + pkg + "/package.json"));
    assert.equal(manifest.version, version, pkg);
    manifests[pkg] = manifest;
  }
  assert.equal(source("python/pyproject.toml").match(/^version = "(.+)"$/m)?.[1], version, "Python");
  const browser = source("packages/browser/index.d.ts");
  const server = source("packages/server/index.d.ts");
  const protocol = source("contracts/host.md");
  const login = declaration(browser, "SignInOptions");
  const embedded = login.includes("'embedded'");
  const routes = Array.from(protocol.matchAll(/^\| (GET|POST) \| (\/\w+) \|/gm), m => m[1] + " /auth" + m[2]);
  assert.deepEqual(routes, ["POST /auth/login", "GET /auth/callback", "GET /auth/session",
    "POST /auth/complete", "POST /auth/cancel", "POST /auth/logout"]);
  assert.match(login, /mode\?: 'popup' \| 'redirect'/);
  assert.equal(login.includes("container?: HTMLElement"), embedded);
  assert.equal(server.includes("frameOrigin?: string"), embedded);
  assert.equal(source("python/src/seer_authority/auth.py").includes("SEER_FRAME_ORIGIN"), embedded);
  assert.equal(protocol.includes("mode=embedded"), embedded);

  const exports = manifests.browser.exports;
  assert.ok(exports["./style.css"]);
  const brand = "./brand/button.css" in exports;
  for (const file of ["seer.svg", "tokens.json"]) assert.equal("./brand/" + file in exports, brand);
  const visuals = "./brand/visuals/index.html" in exports;
  for (const id of "abcdefgh") for (const suffix of ["", "-wide"]) {
    assert.equal("./brand/visuals/" + id + suffix + ".svg" in exports, visuals);
  }

  assert.equal(manifests.cli.bin["create-authority"], "./cli.js");
  const cli = source("packages/cli/cli.js");
  const choices = flag => cli.match(new RegExp("\\[--" + flag + " ([\\w|]+)\\]"))?.[1].split("|") ?? [];
  const frameworks = choices("framework");
  const frontends = choices("frontend");
  assert.ok(frameworks.includes("express"));
  assert.deepEqual(frontends, embedded ? ["html", "react", "vue", "svelte"] : []);
  const modes = choices("mode");
  assert.deepEqual(modes, embedded ? ["redirect", "popup", "embedded"] : []);
  assert.equal(cli.includes("doctor [--offline] [--embedded]"), embedded);

  return {
    embedded, brand, visuals, frameworks, frontends, modes, login,
    browser: declaration(browser, "AuthOptions") + "\n" + declaration(browser, "WidgetOptions"),
    react: declaration(source("packages/react/index.d.ts"), "ButtonProps"),
    vue: declaration(source("packages/vue/index.d.ts"), "SignInButton"),
    svelte: declaration(source("packages/svelte/index.d.ts"), "SignInProps"),
    session: declaration(browser, "User") + "\n" + declaration(browser, "Session"),
    server: declaration(server, "PublicUser") + "\n" + declaration(server, "ServerSession"),
    routes,
  };
}

const contract = Object.fromEntries(sdkVersions.map(version => [version, reference(version)]));
const expected = JSON.stringify(contract, null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(output, expected);
else assert.equal(readFileSync(output, "utf8"), expected, "Review changes before regenerating the reference");
console.log("SDK reference verified for " + sdkVersions.join(", "));
