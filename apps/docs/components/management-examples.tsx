import { previewVersion, url, type Lang } from "@/lib/navigation";
import { previewInstall } from "@/lib/examples";
import { apiBase } from "@/lib/management";
import { Code } from "./code";
import { CopyButton } from "./controls";

const origin = "https://id.example.com";
const server = "@seeridia/authority-mcp@" + previewVersion;

export function curlRequest(path: string, flags: string[] = []) {
  // -q skips ~/.curlrc (which could enable redirects). Keep the bearer value out of argv.
  return ["curl -q", ...flags, `-H @- "$SEER_URL${apiBase}${path}" <<< "Authorization: Bearer $SEER_TOKEN"`].join(flags.length ? " \\\n  " : " ");
}

const examples = {
  environment: ["Bash", `set +x
export SEER_URL='${origin}'
read -rsp 'SEER token: ' SEER_TOKEN && export SEER_TOKEN`],
  mcp: ["mcp.json", `{
  "mcpServers": {
    "seer-authority": {
      "command": "npx",
      "args": ["-y", "${server}"],
      "env": {
        "SEER_URL": "${origin}",
        "SEER_TOKEN": "<YOUR_TOKEN>"
      }
    }
  }
}`],
  install: ["@seeridia/authority-management@" + previewVersion, previewInstall("management")],
  wheel: ["seer-authority==" + previewVersion, previewInstall("python")],
  python: ["Python 3.11+", `import asyncio
from seer_authority import ManagementClient

async def main():
    client = ManagementClient()
    page = await client.list_apps(limit=10)
    for app in page["items"]:
        print(app["id"], app["name"])

asyncio.run(main())`],
  list: ["list.mjs", `import { createManagement, ManagementError } from '@seeridia/authority-management'

try {
  const client = createManagement()
  const { scopes } = await client.getIdentity()
  if (!scopes.includes('apps:read')) throw new Error('apps:read')

  const page = await client.listApps({ limit: 10 })
  for (const app of page.items) console.log(app.id, app.name)
  if (page.nextCursor) {
    const next = await client.listApps({ limit: 10, cursor: page.nextCursor })
    console.log(next.items.length)
  }
} catch (error) {
  if (!(error instanceof ManagementError)) throw error
  console.error(error.status, error.code, error.requestId)
  process.exitCode = 1
}`],
  preview: ["preview.mjs", `import { createManagement } from '@seeridia/authority-management'

const client = createManagement()
const app = await client.getApp({ id: 'blog' })
const result = await client.updateApp({
  id: app.id,
  version: app.version,
  name: 'Blog Preview',
  preview: true
})
if (result.preview) console.log(result.requiresConfirmation)`],
  registration: ["TypeScript", `import { createManagement, type AppInput } from '@seeridia/authority-management'

const client = createManagement()
const app: AppInput = {
  name: 'Blog',
  redirectUris: ['https://blog.example.com/auth/callback'],
  scopes: ['openid', 'profile'],
  policy: { purpose: 'reader', group: null, private: false, listed: false }
}
const result = await client.createApp({
  ...app, application: 'blog', environment: 'staging', preview: true
})
if (result.preview) console.log(result.requiresConfirmation)`],
  operation: ["Node.js", `const operation = await client.getOperation({ id: operationId })
console.log(operation.state)`],
};

function prompt(lang: Lang) {
  return lang === "zh" ? `请在当前设备上为你正在使用的客户端配置 SEER Authority MCP。保留已有的 MCP 配置，只添加名为 seer-authority 的本地服务。

仅在已确认 SEER Authority 为 v0.2.0 或更高版本时使用下方配置。旧管理服务请保留 0.4.1，跳过升级。

使用 stdio 启动 npx -y ${server}。若 npm 尚未同步，请用官方 GitHub Releases v${previewVersion} 归档安装同版管理 SDK 和 MCP，再使用本机 authority-mcp。通过客户端安全引用本机 SEER_URL 和 SEER_TOKEN。不要索取或记录令牌、证书、私钥或路径。

如果缺少配置，请先告诉我如何在本机设置，然后等待我完成。配置后只读取当前身份和权限，告诉我是否连接成功。不要修改线上配置。` :
    `Set up SEER Authority MCP for the client you are using on this device. Keep existing MCP settings and add only a local server named seer-authority.

Use this configuration only for a confirmed SEER Authority v0.2.0 or later. For older management servers, keep 0.4.1 pinned and skip the upgrade.

Run npx -y ${server} over stdio. If npm is still syncing, install the management SDK and MCP from the official GitHub Releases v${previewVersion} archives and use the local authority-mcp executable. Reference SEER_URL and SEER_TOKEN securely on this device. Never request or log tokens, certificates, private keys or their paths.

If either value is missing, tell me how to set it locally and wait for me. Then read only my current identity and permissions and tell me whether the connection worked. Do not change any remote settings.`;
}

export function ManagementExample({ lang, name }: {
  lang: Lang; name: keyof typeof examples | "identity" | "agent" | "tls" | "localMcp";
}) {
  const zh = lang === "zh";
  if (name === "tls") return <details className="schema-details">
    <summary>{zh ? "直连自托管私网时配置 mTLS（可选）" : "Optional mTLS for direct access to a self-hosted private network"}</summary>
    <p>{zh ? "在本机为 HTTPS 客户端成对设置 " : "For HTTPS, set both "}<code>SEER_CLIENT_CERT_FILE</code>
      {zh ? " 和 " : " and "}<code>SEER_CLIENT_KEY_FILE</code>{zh ? "，使用私有 CA 时可另设 " : ". For a private CA, optionally set "}
      <code>SEER_CA_FILE</code>{zh ? "。值均为本机 PEM 文件路径。不要将文件或路径发给 Agent，始终严格校验证书与主机名。" :
        ". Use local PEM file paths. Keep files and paths out of agent conversations. Always verify certificates and hostnames."}</p>
    <p>{zh ? "使用 curl 时，在 " : "For curl, after "}<code>curl -q</code>{zh ? " 后加 " : " add "}
      <code>--cert "$SEER_CLIENT_CERT_FILE" --key "$SEER_CLIENT_KEY_FILE"</code>{zh ? "。仅在设置了 CA 时追加 " :
        ". Only if you set a CA file, append "}<code>--cacert "$SEER_CA_FILE"</code>{zh ? "。" : "."}</p>
  </details>;
  if (name === "localMcp") return <p>{zh ? `下方 npx 命令固定使用 ${previewVersion}。若 npm 无法下载指定版本，请` :
    `The npx command pins ${previewVersion}. If npm cannot resolve this version, `}
    <a href={url(lang, "sdk") + "?version=" + previewVersion + "&package=mcp#packages"}>{zh ? `从官方 GitHub Releases v${previewVersion} 归档安装` : `install from the official GitHub Releases v${previewVersion} archives`}</a>
    {zh ? "，把 command 设为本机 authority-mcp 的绝对路径，args 设为 []。" :
      ", set command to the absolute path of the installed authority-mcp executable and set args to []."}</p>;
  if (name === "identity") return <>
    <Code compact lang={lang} title={`GET  ${apiBase}/me`}>{curlRequest("/me")}</Code>
    <Code compact lang={lang} title={zh ? "200   ·   application/json（节选）" : "200   ·   application/json (excerpt)"}>{`{
  "name": "${zh ? "顾岚" : "River"}",
  "scopes": ["apps:read"],
  "apps": ["blog"]
}`}</Code>
  </>;
  if (name === "agent") {
    const text = prompt(lang);
    return <div className="agent-prompt">{text}
      <CopyButton lang={lang} action={zh ? "复制提示词" : "Copy prompt"} value={text} icon="page-copy"/>
    </div>;
  }
  const [title, code] = examples[name];
  return <Code compact lang={lang} title={title}>{code}</Code>;
}
