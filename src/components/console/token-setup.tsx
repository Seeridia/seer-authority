"use client";
import { ArrowRight, BookOpen, Check, Eye, EyeOff, FileText, Terminal } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type TokenView, tokenPattern } from "@/lib/management";
import { currentSdkVersion } from "@/lib/sdk-version";
import { Status, Tile } from "./common";
import { Screen } from "./screen";
import {
  CopyBlock,
  displayDate,
  External,
  home,
  permission,
  SecretNote,
  TokenHeading,
  useCopy,
} from "./token-shared";

export type Issued = { token: TokenView; secret: string; apps: string; rotated: boolean };
const mcpPackage = `@seeridia/authority-mcp@${currentSdkVersion}`;

export function mcpJSON(origin: string, token: string) {
  return `{
  "mcpServers": {
    "seer-authority": {
      "command": "npx",
      "args": ["-y", "${mcpPackage}"],
      "env": {
        "SEER_URL": ${JSON.stringify(origin)},
        "SEER_TOKEN": ${JSON.stringify(token)}
      }
    }
  }
}`;
}
export function agentPrompt(origin: string) {
  return (
    "请先检查当前客户端的 MCP 配置，保留已有服务，只在本机添加名为 seer-authority 的 SEER Authority MCP 服务。\n\n使用 stdio 启动 npx -y " +
    mcpPackage +
    "，设置 SEER_URL 为 " +
    origin +
    "。请通过客户端支持的安全方式引用本机环境变量 SEER_TOKEN。不要在聊天中索要或显示令牌，不要把令牌值写入日志或项目文件。\n\n如果没有可用的令牌，或客户端无法安全引用该变量，请说明如何在本机设置，等我完成后再继续。配置完成后，只查询当前身份和权限，告诉我连接是否成功。不要修改线上配置。"
  );
}
function Manual({ origin, issued }: { origin: string; issued?: Issued }) {
  const [visible, reveal] = useState(false);
  const [draft, change] = useState("");
  const [saved, save] = useState("");
  const [invalid, mark] = useState(false);
  const { copy, feedback } = useCopy();
  const secret = issued?.secret || saved;
  const config = secret ? mcpJSON(origin, secret) : "";
  const copyConfig = () => copy(config, "已复制含令牌的配置。请勿粘贴到聊天中。");
  useEffect(() => {
    function clear() {
      save("");
      change("");
      reveal(false);
    }
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  function generate() {
    const value = draft.trim();
    if (!tokenPattern.test(value)) {
      mark(true);
      return;
    }
    save(value);
    change("");
    mark(false);
    reveal(false);
  }
  return (
    <section className="sa-panel pat-plain">
      <header className="pat-desktop">
        <h2>
          <FileText />
          复制到客户端配置文件
        </h2>
        {issued && (
          <div className="pat-inline">
            <Status tone="info">{issued.token.name}</Status>
            <small>
              {permission(issued.token)} · {issued.apps}
            </small>
          </div>
        )}
      </header>
      {secret ? (
        <>
          <p>
            适用于支持 mcpServers 的客户端。
            <span className="pat-desktop">已有其他服务时，只合并 seer-authority 这一项。</span>
            <span className="pat-mobile">合并时请保留已有的服务。</span>
          </p>
          <CopyBlock label="mcp.json" text={config} copy={copyConfig} />
          <div className="pat-actions pat-config-actions">
            <Button onClick={copyConfig}>复制完整配置</Button>
            <SecretNote>
              <span className="pat-desktop">
                配置含完整令牌，只能保存在本机。请勿发到聊天或提交到代码仓库。
              </span>
              <span className="pat-mobile">配置含令牌，仅限本机保存。请勿发送或提交到仓库。</span>
            </SecretNote>
            <a className="pat-link pat-end" href={home}>
              完成 <Check />
            </a>
          </div>
          {feedback}
          {!issued && (
            <button type="button" className="pat-link" onClick={() => save("")}>
              换一个令牌
            </button>
          )}
        </>
      ) : (
        <>
          <p>粘贴个人访问令牌，在本机生成配置。离开本页后需重新输入。</p>
          <div className="pat-manual">
            <label htmlFor="pat-local">个人访问令牌</label>
            <div className="pat-secret-input">
              <Input
                id="pat-local"
                type={visible ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                value={draft}
                placeholder="seer_pat_…"
                aria-invalid={invalid}
                maxLength={180}
                onChange={(e) => {
                  change(e.target.value);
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
            <Button disabled={!draft.trim()} onClick={generate}>
              生成配置
            </Button>
          </div>
          {invalid && (
            <div className="pat-error" role="alert">
              请粘贴以 seer_pat_ 开头的完整令牌。
            </div>
          )}
          <div className="pat-inline">
            <small>没有可用的令牌？</small>
            <a className="pat-link" href={home + "/new"}>
              创建令牌 <ArrowRight />
            </a>
          </div>
        </>
      )}
    </section>
  );
}
function Agent({ origin }: { origin: string }) {
  const text = agentPrompt(origin);
  const { copy, feedback } = useCopy();
  return (
    <section className="sa-panel pat-plain">
      <header className="pat-desktop">
        <h2>
          <Terminal />让 Agent 帮你配置
        </h2>
      </header>
      <p>先在本机设置环境变量 SEER_TOKEN，再把下方提示词发给 Agent。请勿附上令牌或完整配置。</p>
      <div className="pat-prompt">{text}</div>
      <div className="pat-actions">
        <Button onClick={() => copy(text, "已复制提示词，不含令牌。")}>复制提示词</Button>
        <small>提示词不含令牌。</small>
        <a className="pat-link pat-end" href={home}>
          完成 <Check />
        </a>
      </div>
      {feedback}
    </section>
  );
}
export function MCPPage({ issued, initial }: { issued?: Issued; initial?: "agent" | "manual" }) {
  const query = useSearchParams();
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);
  return (
    <Screen page="mcp">
      <TokenHeading
        title="MCP 接入"
        description={
          <span className="pat-desktop pat-long">选择一种方式，在本机连接 SEER Authority。</span>
        }
        mcp
      />
      <Tabs
        className="pat-tabs"
        defaultValue={initial ?? (query.get("tab") === "agent" ? "agent" : "manual")}
      >
        <TabsList aria-label="MCP 接入方式">
          <TabsTrigger value="manual">手动配置</TabsTrigger>
          <TabsTrigger value="agent">发给 Agent</TabsTrigger>
        </TabsList>
        <TabsContent value="manual">
          {origin && <Manual issued={issued} origin={origin} />}
        </TabsContent>
        <TabsContent value="agent">{origin && <Agent origin={origin} />}</TabsContent>
      </Tabs>
    </Screen>
  );
}
export function Created({
  issued,
  onSetup,
}: {
  issued: Issued;
  onSetup: (mode: "manual" | "agent") => void;
}) {
  const { token, secret, apps, rotated } = issued;
  const { copy, feedback } = useCopy();
  const copyToken = () => copy(secret, "已复制令牌。请妥善保存。");
  return (
    <Screen page="tokens">
      <TokenHeading
        title={rotated ? "令牌已轮换" : "令牌已创建"}
        description={
          <>
            <span className="pat-desktop">完整令牌只显示一次，请在离开本页前保存。</span>
            <span className="pat-mobile">离开本页后无法再查看完整令牌，请先保存。</span>
          </>
        }
      />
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
        <CopyBlock label="SEER_TOKEN" text={secret} copy={copyToken} />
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
          <Button variant="secondary" onClick={copyToken}>
            复制令牌
          </Button>
          <a className="pat-link pat-end" href={home}>
            我已保存，返回列表 <ArrowRight />
          </a>
        </div>
        {feedback}
      </section>
      <section className="sa-panel pat-desktop">
        <header>
          <h2>使用令牌</h2>
        </header>
        <div className="pat-line">
          <Tile icon={Terminal} tone="info" />
          <div>
            <strong>交给 Agent 配置</strong>
            <small>提示词只引用本机环境变量 SEER_TOKEN，不含令牌值。</small>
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
