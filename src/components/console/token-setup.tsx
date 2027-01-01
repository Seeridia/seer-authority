"use client";
import {
  ArrowRight,
  BookOpen,
  Check,
  Eye,
  EyeOff,
  FileText,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { tokenPattern } from "@/lib/management";
import { Status, Tile } from "./common";
import { useCopy } from "./copy";
import { Screen } from "./screen";
import {
  agentPrompt,
  home,
  type Issued,
  localMcpJSON,
  type McpSetup,
  type McpTab,
  mcpJSON,
  mcpPath,
  permission,
} from "./token-model";
import { CopyBlock, displayDate, External, NewTokenLink, SecretNote } from "./token-shared";

function Manual({
  origin,
  summary,
  local,
}: {
  origin: string;
  summary?: McpSetup["summary"];
  local: RefObject<string>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [visible, reveal] = useState(false);
  const [filled, setFilled] = useState(false);
  const [generated, show] = useState(!!summary);
  const [invalid, mark] = useState(false);
  const clipboard = useCopy(
    "已复制配置模板，不含令牌。",
    "无法访问剪贴板。请手动复制模板，在本机将 <local-token> 替换为令牌。",
  );
  useEffect(() => {
    if (generated) return;
    const field = input.current;
    if (!field) return;
    const clear = () => {
      field.value = "";
      reveal(false);
      setFilled(false);
      mark(false);
    };
    window.addEventListener("pagehide", clear);
    return () => {
      field.value = "";
      window.removeEventListener("pagehide", clear);
    };
  }, [generated]);
  function generate() {
    const field = input.current;
    if (!field) return;
    const token = field.value.trim();
    if (!tokenPattern.test(token)) {
      mark(true);
      field.focus();
      return;
    }
    local.current = token;
    field.value = "";
    setFilled(false);
    show(true);
    mark(false);
    reveal(false);
  }
  function copyFullConfig() {
    const text = localMcpJSON(origin, local.current);
    if (!text) {
      show(false);
      return;
    }
    void clipboard.write(text, "已复制含令牌的完整配置。请仅保存在本机。");
  }
  return (
    <section className="sa-panel pat-plain" data-generated={generated}>
      <header className="pat-desktop">
        <h2>
          <FileText />
          复制到客户端配置文件
        </h2>
        {summary && (
          <div className="pat-inline">
            <Status tone="info">{summary.name}</Status>
            <small>{summary.access}</small>
          </div>
        )}
      </header>
      {generated ? (
        <>
          <div className="pat-config-body">
            <p>
              适用于支持 mcpServers 的客户端。
              <span className="pat-desktop">已有其他服务时，只合并 seer-authority 这一项。</span>
              <span className="pat-mobile">合并时请保留已有的服务。</span>
            </p>
            <CopyBlock
              label="mcp.json"
              text={mcpJSON(origin)}
              clipboard={clipboard}
              copyLabel="复制配置模板（不含令牌）"
            />
            <SecretNote>
              <span>
                预览已隐藏令牌。复制完整配置会包含令牌，仅限本机使用，请勿分享或提交到仓库。
              </span>
            </SecretNote>
          </div>
          <div className="pat-actions pat-config-actions">
            <Button onClick={copyFullConfig}>复制完整配置</Button>
            <a className="pat-link pat-end" href={home}>
              完成 <Check />
            </a>
          </div>
          {clipboard.feedback}
          {!summary && (
            <button
              type="button"
              className="pat-link"
              onClick={() => {
                local.current = "";
                show(false);
                requestAnimationFrame(() => input.current?.focus());
              }}
            >
              换一个令牌
            </button>
          )}
        </>
      ) : (
        <>
          <p>粘贴个人访问令牌，在本机生成配置。切换接入方式或离开本页后需重新输入。</p>
          <div className="pat-manual">
            <label htmlFor="pat-local">个人访问令牌</label>
            <div className="pat-secret-input">
              <Input
                ref={input}
                id="pat-local"
                type={visible ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                placeholder="seer_pat_…"
                aria-invalid={invalid}
                aria-describedby={invalid ? "pat-local-error" : undefined}
                maxLength={180}
                onChange={(event) => {
                  setFilled(!!event.target.value.trim());
                  mark(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") generate();
                }}
              />
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={visible ? "隐藏令牌" : "显示令牌"}
                onClick={() => reveal(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </Button>
            </div>
            <Button disabled={!filled} onClick={generate}>
              生成配置
            </Button>
          </div>
          {invalid && (
            <div className="pat-error" id="pat-local-error" role="alert">
              请粘贴以 seer_pat_ 开头的完整令牌。
            </div>
          )}
          <div className="pat-inline">
            <small>没有可用的令牌？</small>
            <NewTokenLink from="manual" />
          </div>
        </>
      )}
    </section>
  );
}
function Agent() {
  const clipboard = useCopy("已复制提示词，不含令牌。");
  return (
    <section className="sa-panel pat-plain pat-agent">
      <header className="pat-desktop">
        <h2>
          <Terminal />让 Agent 配置 MCP
        </h2>
      </header>
      <div className="pat-agent-body">
        <p>先在本机设置私网地址 SEER_URL 和令牌 SEER_TOKEN，再把下方提示词发给 Agent。</p>
        <div className="pat-prompt" ref={clipboard.target}>
          {agentPrompt}
        </div>
        <div className="pat-actions">
          <Button onClick={clipboard.copy}>复制提示词</Button>
          <small className="pat-safe">
            <ShieldCheck aria-hidden />
            提示词不含令牌。
          </small>
        </div>
        {clipboard.feedback}
      </div>
      <div className="pat-inline pat-end">
        <NewTokenLink from="agent" />
        <a className="pat-link" href={home}>
          完成 <Check />
        </a>
      </div>
    </section>
  );
}
export function MCPPage({
  initial,
  issuedToken,
}: {
  initial?: McpSetup;
  issuedToken?: RefObject<string>;
}) {
  const query = useSearchParams();
  const pastedToken = useRef("");
  const local = issuedToken ?? pastedToken;
  const [setup, setSetup] = useState<McpSetup>(
    initial ?? { tab: query.get("tab") === "agent" ? "agent" : "manual" },
  );
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
    const clear = () => {
      local.current = "";
    };
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, [local]);
  return (
    <Screen page="mcp" title="MCP 接入" actions={<External mcp />}>
      <Tabs
        className="pat-tabs"
        value={setup.tab}
        onValueChange={(tab) => {
          if ((tab !== "manual" && tab !== "agent") || tab === setup.tab) return;
          local.current = "";
          setSetup({ tab });
          window.history.replaceState(window.history.state, "", mcpPath(tab));
        }}
      >
        <TabsList aria-label="MCP 接入方式">
          <TabsTrigger value="manual">手动配置</TabsTrigger>
          <TabsTrigger value="agent">发给 Agent</TabsTrigger>
        </TabsList>
        <TabsContent value="manual">
          {setup.tab === "manual" && origin && (
            <Manual local={local} summary={setup.summary} origin={origin} />
          )}
        </TabsContent>
        <TabsContent value="agent">{setup.tab === "agent" && <Agent />}</TabsContent>
      </Tabs>
    </Screen>
  );
}
export function Created({ issued, onSetup }: { issued: Issued; onSetup: (mode: McpTab) => void }) {
  const { token, secret, apps, rotated } = issued;
  const clipboard = useCopy("已复制令牌。请妥善保存。");
  const title = rotated ? "令牌已轮换" : "令牌已创建";
  if (!secret) {
    return (
      <Screen page="tokens" title={title} actions={<External />}>
        <section className="sa-panel">
          <p role="status">令牌已签发，无法再次查看完整值。若未保存，请在令牌详情中轮换或撤销。</p>
          <a className="pat-link" href={home + "/" + token.id}>
            查看令牌 <ArrowRight />
          </a>
        </section>
      </Screen>
    );
  }
  return (
    <Screen
      page="tokens"
      title={title}
      actions={<External />}
      summary={<p>完整令牌只显示一次，请在离开本页前保存。</p>}
    >
      <section className="sa-panel pat-created pat-plain">
        <header>
          <h2>
            <Check />
            {token.name}
            <Status tone="info">
              {permission(token)}
              <span className="pat-mobile"> · {apps}</span>
            </Status>
          </h2>
          <small className="pat-desktop">
            {apps}　/　{displayDate(token.expiresAt)}
            {token.expiresAt ? " 到期" : ""}
          </small>
        </header>
        <CopyBlock label="SEER_TOKEN" text={secret} clipboard={clipboard} />
        <SecretNote>
          <span className="pat-desktop">
            请存入密码管理器或本机密钥环。不要把令牌发送给 Agent。
          </span>
          <span className="pat-mobile">请存入本机密码库，不要发给 Agent。</span>
        </SecretNote>
        {rotated && (
          <p>
            {token.previousUntil
              ? "旧令牌将在 " +
                new Date(token.previousUntil).toLocaleString("zh-CN") +
                " 失效。请在此之前更新客户端配置。"
              : "旧令牌已失效，请更新客户端配置。"}
          </p>
        )}
        <div className="pat-actions">
          <Button onClick={() => onSetup("manual")}>配置 MCP</Button>
          <Button variant="secondary" onClick={clipboard.copy}>
            复制令牌
          </Button>
          <a className="pat-link pat-end" href={home}>
            我已保存，返回列表 <ArrowRight />
          </a>
        </div>
        {clipboard.feedback}
      </section>
      <section className="sa-panel pat-desktop">
        <header>
          <h2>使用令牌</h2>
        </header>
        <div className="pat-line">
          <Tile icon={Terminal} tone="info" />
          <div>
            <strong>交给 Agent 配置</strong>
            <small>提示词只引用本机环境变量，不含令牌值。</small>
          </div>
          <button className="pat-link pat-end" type="button" onClick={() => onSetup("agent")}>
            查看提示词 <ArrowRight />
          </button>
        </div>
        <div className="pat-line">
          <Tile icon={BookOpen} tone="info" />
          <div>
            <strong>通过 API 管理</strong>
            <small>按照文档站的快速开始指南验证身份和权限。</small>
          </div>
          <div className="pat-end">
            <External>打开文档</External>
          </div>
        </div>
      </section>
    </Screen>
  );
}
