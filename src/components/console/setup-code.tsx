"use client";

import { ArrowUpRight } from "lucide-react";
import type { Application } from "@/lib/policy";
import { currentSdkVersion } from "@/lib/sdk-version";
import { CopyValue, Panel } from "./blocks";
import styles from "./setup.module.css";
import {
  admissionGuide,
  backs,
  fronts,
  type SetupChoices,
  sdkExample,
  sdkVersions,
  setupGuide,
  usesSdk,
} from "./setup-model";

export function Guide({ choices, managed }: { choices: SetupChoices; managed: boolean }) {
  const guide = setupGuide(choices, managed);
  return (
    <a target="_blank" rel="noopener noreferrer" href={guide.href}>
      {guide.label} <ArrowUpRight aria-hidden />
      <span className="sr-only">（在新标签页打开）</span>
    </a>
  );
}

export function SetupCode({
  choices,
  app,
  issuer,
  frame,
  origins,
  version,
}: {
  choices: SetupChoices;
  app: Application;
  issuer: string;
  frame?: string;
  origins?: readonly string[];
  version: (value: string) => void;
}) {
  const { mode, front, back } = choices;
  const sdk = usesSdk(mode);
  const example = sdkExample(choices, app, issuer, frame, origins);
  const strictPython = app.managed && back === "fastapi";
  return (
    <div className="sa-stack">
      {example && (
        <Panel title="安装 SDK">
          <label>
            示例版本
            <select value={choices.version} onChange={(e) => version(e.target.value)}>
              {sdkVersions.map((value) => (
                <option value={value} key={value}>
                  {value}
                  {value === currentSdkVersion && "（当前）"}
                </option>
              ))}
            </select>
          </label>
          {choices.version !== currentSdkVersion && (
            <p>SDK {choices.version} 不支持布局和配色参数，示例仅传入登录方式和语言。</p>
          )}
          {strictPython && (
            <p>
              FastAPI
              教程只包含基础登录。严格访问还需服务端逐次复核，以下配置无法单独满足要求。可改选带增强准入示例的
              Node.js 组合。
            </p>
          )}
          <p>
            {fronts[front]} + {backs[back]} · 在已有项目中使用 Node.js 24 或更高版本。
            {example.pip && "请在 Python 3.11 或更高版本的虚拟环境中安装后端依赖。"}
          </p>
          <CopyValue value={example.install} label="复制 npm 安装命令" />
          {example.pip && <CopyValue value={example.pip} label="复制 Python 安装命令" />}
        </Panel>
      )}
      <Panel title={sdk ? "配置服务端" : mode === "gateway" ? "配置访问网关" : "配置 OIDC 客户端"}>
        {example ? (
          <>
            <p>
              仅在服务端设置环境变量。将交付文件的 clientSecret 填入
              SEER_CLIENT_SECRET，勿提交密钥。
            </p>
            {!example.origin && (
              <p>
                请将 SEER_APP_URL 填为本站 /auth/callback 对应的 HTTPS 来源，不含路径。
                {mode === "embedded" && "该来源须允许嵌入登录，并与登录入口使用不同主机。"}
              </p>
            )}
            {example.pip ? (
              <p>为 SQLite 会话文件准备私有可写目录。</p>
            ) : (
              <p>
                填入 PostgreSQL 连接地址 DATABASE_URL，按教程在部署前执行 store.setup()
                初始化会话存储。
              </p>
            )}
            {app.managed && !strictPython && (
              <p>
                登记服务身份。将独立的 HTTPS 服务入口填入 SEER_SERVICE_ORIGIN，将交付文件的
                serviceToken 填入 SEER_SERVICE_KEY，并核对客户端证书、私钥与 CA 文件路径。
              </p>
            )}
            <CopyValue label="复制服务端环境变量" value={example.environment} />
            <p>示例使用默认的 openid。文档中的 profile 需额外登记，未登记时请省略 scopes 参数。</p>
          </>
        ) : sdk ? (
          <p>
            {fronts[front]} + {backs[back]}{" "}
            暂无组合教程。请查看站内协议参考，或返回上一步选择有教程的组合。
          </p>
        ) : (
          <>
            {mode === "gateway" && (
              <p>将网关登记为 OIDC 客户端。网关负责接收回调，业务应用仅接收经网关验证的请求。</p>
            )}
            <strong>发现文档</strong>
            <CopyValue
              label="复制发现文档地址"
              value={`${issuer}/.well-known/openid-configuration`}
            />
            <strong>客户端 ID</strong>
            <CopyValue label="复制客户端 ID" value={app.id} />
            <p>
              使用授权码模式、PKCE S256 和 client_secret_basic，从 openid
              开始。密钥从交付文件读取，只在服务端使用。
            </p>
          </>
        )}
        <strong>已登记的回调地址</strong>
        {app.redirects.map((uri) => (
          <CopyValue key={uri} value={uri} label="复制回调地址" />
        ))}
        {(app.managed || mode === "gateway") && (
          <p>
            {mode === "gateway" ? "网关须在每次转发前" : "严格访问须在服务端对每个受保护请求"}
            复核访问资格。撤权或复核失败时拒绝访问。
            <a
              href={sdk ? `${admissionGuide}?version=${choices.version}` : admissionGuide}
              target="_blank"
              rel="noopener noreferrer"
            >
              增强准入参考<span className="sr-only">（在新标签页打开）</span>
            </a>
          </p>
        )}
        {example?.server && example.component && (
          <details className={styles.example}>
            <summary>
              查看 {backs[back]} 和 {fronts[front]} 代码
            </summary>
            <p>
              通过同源代理将 /auth/* 和 /api/me 转发到 127.0.0.1:4100。
              {example.pip
                ? "保存为 app.py，使用 python -m uvicorn app:app --host 127.0.0.1 --port 4100 --no-access-log 启动。"
                : "保存为 server.mjs，使用 node server.mjs 启动。认证路由应先于全局表单解析中间件挂载。"}
            </p>
            <CopyValue label="复制服务端代码" value={example.server} />
            <strong>登录组件</strong>
            {front === "browser" && (
              <p>
                在页面中添加 {'<div id="sign-in"></div>'}，通过打包工具加载模块，卸载时调用
                cleanup()。
              </p>
            )}
            <CopyValue label="复制登录组件" value={example.component} />
          </details>
        )}
        {example && (back === "next" || back === "nuxt") && (
          <p>
            按下方教程配置 {backs[back]} 路由和组件。使用 Node.js 服务端，并在每个受保护接口调用
            auth.guard。
            {mode === "redirect" && "托管登录请将按钮的 mode 设为 redirect。"}
          </p>
        )}
        <Guide choices={choices} managed={app.managed} />
      </Panel>
    </div>
  );
}
