"use client";
import { useState } from "react";
import {
  BookOpen,
  ChevronRight,
  Database,
  KeyRound,
  PanelsTopLeft,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import {
  backends,
  frontends,
  matrix,
  install,
  pythonInstall,
  type Pair,
} from "@/lib/examples";
import { url, type Lang } from "@/lib/navigation";
import contracts from "@/lib/sdk-contract.json";
import { Code } from "./code";
import { DocLink, useVersion } from "./preferences";

export function Examples({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release } = useVersion();
  const [group, choose] = useState(0);
  const entries = [
    [
      BookOpen,
      1,
      "Blog",
      "React + Express",
      zh ? "登录时保留评论草稿" : "Keep a comment draft during sign-in",
      "quickstarts",
      "?pair=react-express&mode=embedded",
    ],
    [
      Database,
      1,
      zh ? "数据面板" : "Dashboard",
      "React + FastAPI",
      zh ? "检查会话和 API 权限" : "Check the session and API permissions",
      "quickstarts",
      "?pair=react-fastapi&mode=embedded",
    ],
    [
      ShieldCheck,
      3,
      zh ? "管理页" : "Admin area",
      "Vue + Node.js",
      zh ? "每次请求都检查权限" : "Check access on every request",
      "protect",
      "",
    ],
    [
      UserRound,
      2,
      zh ? "已有应用" : "Existing app",
      "OpenID Connect",
      zh ? "填写发现地址和回调地址" : "Set up discovery and callbacks",
      "oidc",
      "",
    ],
    [
      KeyRound,
      3,
      zh ? "访问网关" : "Access gateway",
      zh ? "自托管" : "Self-hosted",
      zh ? "限制对内网服务的访问" : "Restrict access to a private service",
      "self-host",
      "",
    ],
    [
      PanelsTopLeft,
      1,
      zh ? "文章评论" : "Article comments",
      "JavaScript + Express",
      zh ? "在文章内登录" : "Sign in without leaving an article",
      "embedded",
      "",
    ],
  ] as const;
  return (
    <>
      <div className="tabs">
        {(zh
          ? ["全部", "同页登录（SDK 0.2.0+）", "已有应用", "访问控制"]
          : ["All", "Embedded sign-in (SDK 0.2.0+)", "Existing apps", "Access control"]
        ).map((name, i) => (
          <button
            key={name}
            aria-pressed={i === group}
            onClick={() => choose(i)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="project-list">
        {entries
          .filter(
            (row) =>
              (!group || row[1] === group) &&
              (row[1] !== 1 || contracts[release].embedded),
          )
          .map(([Icon, , title, stack, task, page, query]) => (
            <DocLink key={page + query} href={url(lang, page) + query}>
              <Icon aria-hidden size={21} />
              <span>
                {title}
                <small>
                  {stack}　/　{task}
                </small>
              </span>
              <ChevronRight size={16} />
            </DocLink>
          ))}
      </div>
    </>
  );
}
export function Frameworks({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release } = useVersion();
  const [pair, pick] = useState<Pair>(matrix[0]);
  const links = matrix.filter((x) => x.front === pair.front);
  const route =
    url(lang, "quickstarts") + "?pair=" + pair.front + "-" + pair.back;
  const command =
    install(pair, "npm", false, release) +
    (pair.back === "fastapi" ? "\n" + pythonInstall(release) : "");
  return (
    <div className="stack-picker">
      <h2>{zh ? "前端" : "Frontend"}</h2>
      <div className="tabs">
        {Object.entries(frontends).map(([id, label]) => (
          <button
            key={id}
            aria-pressed={id === pair.front}
            onClick={() =>
              pick(
                matrix.find((x) => x.front === id && x.back === pair.back) ??
                  matrix.find((x) => x.front === id)!,
              )
            }
          >
            {label}
          </button>
        ))}
      </div>
      <h2>{zh ? "服务端" : "Backend"}</h2>
      <div className="tabs">
        {links.map((x) => (
          <button
            key={x.back}
            aria-pressed={x.back === pair.back}
            onClick={() => pick(x)}
          >
            {backends[x.back]}
          </button>
        ))}
      </div>
      <div className="stack-result">
        <strong>
          {frontends[pair.front]} + {backends[pair.back]}
        </strong>
        <Code lang={lang} title={"SDK " + release}>
          {command}
        </Code>
        <div className="actions">
          <DocLink className="button primary" href={route}>
            {zh ? "查看接入指南" : "View quickstart"}
          </DocLink>
          {contracts[release].embedded && (
            <DocLink className="button" href={route + "&mode=embedded"}>
              {zh ? "同页登录指南" : "Embedded sign-in guide"}
            </DocLink>
          )}
        </div>
      </div>
      <DocLink href={url(lang, "quickstarts") + "#matrix"}>
        {zh ? "查看所有组合和测试结果" : "All combinations and test results"}
      </DocLink>
    </div>
  );
}
