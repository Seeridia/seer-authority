import {
  presetName,
  sameAccess,
  type TokenConfig,
  type TokenList,
  type TokenView,
  tokenPattern,
} from "@/lib/management";
import { currentSdkVersion } from "@/lib/sdk-version";
import { distinctLabel } from "./model";

export const home = "/admin/tokens";
export const labels = { read: "只读", apps: "应用管理", full: "完整管理", custom: "自定义" };
export function permission(t: Pick<TokenView, "scopes" | "apps">) {
  return labels[presetName(t.scopes, t.apps)];
}

export function audience(t: Pick<TokenView, "apps">, apps: TokenList["apps"]) {
  if (t.apps === null) return "所有应用（含新增应用）";
  return t.apps
    .map((id) => {
      const app = apps.find((item) => item.id === id);
      return app ? distinctLabel(app, apps) : "已移除的应用";
    })
    .join("、");
}

export function reviewEdit(config: TokenConfig, original?: TokenView, current?: TokenView) {
  const changingAccess = !!original && !sameAccess(config, original);
  return {
    changingAccess,
    unchanged: !!original && !changingAccess && original.name === config.name,
    stale:
      !!original && (current?.version !== original.version || current.status !== original.status),
    notice:
      changingAccess && current?.pending ? `保存后，${current.pending} 项待确认的请求将失效。` : "",
  };
}

export type Issued = { token: TokenView; secret?: string; apps: string; rotated: boolean };
export type McpTab = "manual" | "agent";
export type McpSetup = { tab: McpTab; summary?: { name: string; access: string } };

// Only the display summary belongs in tab state and navigation.
export function startSetup({ token, apps }: Issued, tab: McpTab): McpSetup {
  return tab === "agent"
    ? { tab }
    : { tab, summary: { name: token.name, access: `${permission(token)} · ${apps}` } };
}

export function mcpPath(tab: McpTab) {
  return tab === "agent" ? "/admin/mcp?tab=agent" : "/admin/mcp";
}

export function createPath(from?: McpTab) {
  return from ? `${home}/new?from=mcp-${from}` : `${home}/new`;
}

export function returnPath(search: string) {
  const from = new URLSearchParams(search).get("from");
  const path =
    from === "mcp-agent" ? mcpPath("agent") : from === "mcp-manual" ? mcpPath("manual") : home;
  return `${path}#create-token`;
}

const mcpPackage = `@seeridia/authority-mcp@${currentSdkVersion}`;

function mcpConfig(origin: string, value: string) {
  return `{
  "mcpServers": {
    "seer-authority": {
      "command": "npx",
      "args": ["-y", "${mcpPackage}"],
      "env": {
        "SEER_URL": ${JSON.stringify(new URL(origin).origin)},
        "SEER_TOKEN": ${JSON.stringify(value)}
      }
    }
  }
}`;
}

export function mcpJSON(origin: string) {
  return mcpConfig(origin, "<local-token>");
}

// Only build the credential-bearing variant for an explicit local copy.
export function localMcpJSON(origin: string, token: string) {
  return tokenPattern.test(token) ? mcpConfig(origin, token) : null;
}

export const agentPrompt = `为当前客户端添加名为 seer-authority 的本地 stdio 服务，保留其他配置。

使用 npx -y ${mcpPackage}。安全引用本机环境变量 SEER_URL 和 SEER_TOKEN。需要双向 TLS 时，成对引用 SEER_CLIENT_CERT_FILE 和 SEER_CLIENT_KEY_FILE。

如果缺少配置或客户端无法安全引用变量，请先告诉我如何在本机补齐。不要在聊天中索要或显示令牌，也不要把密钥写入日志或仓库。连接后只调用 seer_get_identity 和 seer_get_permissions，告诉我连接是否成功，不修改线上配置。`;
