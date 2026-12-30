"use client";

import { useState } from "react";
import { frontend } from "@/lib/examples";
import contracts from "@/lib/sdk-contract.json";
import { type Lang, url } from "@/lib/navigation";
import { DocLink, useVersion, VersionPicker } from "./preferences";
import { SignInDemo } from "./sign-in-demo";
import { Code } from "./code";

export function EmbeddedGuide({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release } = useVersion();
  const [python, select] = useState(false);
  const [title, snippet] = frontend(
    "react",
    lang,
    python ? "fastapi" : "express",
    release,
    true,
  );
  const guide =
    url(lang, "quickstarts") +
    "?pair=react-" +
    (python ? "fastapi" : "express") +
    "&mode=embedded";
  return (
    <>
      <VersionPicker lang={lang} />
      {!contracts[release].embedded ? (
        <p>
          {zh
            ? "要使用同页登录，请切换到 SDK 0.2.0 或更高版本。"
            : "Choose SDK 0.2.0 or later to use embedded sign-in."}
        </p>
      ) : (
        <>
          <div className="tabs">
            <button aria-pressed={!python} onClick={() => select(false)}>
              React + Express
            </button>
            <button aria-pressed={python} onClick={() => select(true)}>
              React + FastAPI
            </button>
            <DocLink href={url(lang, "frameworks")}>
              {zh ? "其他框架" : "More frameworks"}
            </DocLink>
          </div>
          <SignInDemo lang={lang} guide />
          <p>
            <DocLink href={guide + "#install"}>
              {zh
                ? "安装依赖并配置后端"
                : "Install dependencies and set up the backend"}
            </DocLink>
          </p>
          <h2 id="origin" className="step" data-step="01">
            {zh ? "配置域名" : "Configure origins"}
          </h2>
          <p>
            {zh
              ? "在应用的接入配置中，将网站来源设为"
              : "Set the allowed parent origin to"}{" "}
            <code>https://blog.example.com</code>
            {zh
              ? "，回调地址填"
              : " and register the complete callback URL"}{" "}
            <code>https://blog.example.com/auth/callback</code>
            {zh ? "。" : "."}
          </p>
          <Code
            compact
            lang={lang}
            title={zh ? "服务端环境变量" : "Server environment"}
          >
            {
              "SEER_APP_URL=https://blog.example.com\nSEER_FRAME_ORIGIN=https://login.example.com"
            }
          </Code>
          <p>
            {zh
              ? "只在服务端设置应用密钥。每个应用后端只填一个登录框来源，私网应用必须选私网登录框。"
              : "Keep the client secret on the server. Set one frame origin per app backend. Private apps require the private frame."}{" "}
            <DocLink href={url(lang, "self-host") + "#embedded-host"}>
              {zh ? "配置公网和私网登录框" : "Configure public and private frames"}
            </DocLink>
          </p>
          <h2 id="button" className="step" data-step="02">
            {zh ? "添加按钮" : "Add the button"}
          </h2>
          <Code title={title} lang={lang}>
            {snippet}
          </Code>
          <h2 id="session" className="step" data-step="03">
            {zh ? "检查登录结果" : "Check the session"}
          </h2>
          <Code
            title={zh ? "浏览器" : "Browser"}
            lang={lang}
          >{`const response = await fetch('/auth/session', { cache: 'no-store' })
if (!response.ok) throw Error('Session unavailable')
const session = await response.json()
if (session.status === 'authenticated') {
  document.querySelector('#comment')?.focus()
}`}</Code>
          <p>
            {zh
              ? "取消时保留草稿。登录成功后，让用户自己发表评论。切换账户后，不向新账户显示之前的草稿。"
              : "Keep the draft on cancel. Let the author submit it after sign-in. Hide private drafts when the account changes."}
          </p>
          <h2 id="help">
            {zh ? "无法在当前页面登录" : "Can't sign in on this page?"}
          </h2>
          <p>
            {zh
              ? "先核对网站来源、浏览器支持和可用的登录方式。"
              : "Check the parent origin, browser support and available sign-in methods."}{" "}
            <DocLink href={url(lang, "identity") + "#availability"}>
              {zh ? "查看同页登录条件" : "Check embedded sign-in requirements"}
            </DocLink>
          </p>
        </>
      )}
    </>
  );
}

export function Playground({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const [phone, resize] = useState(false);
  const [dark, theme] = useState(false);
  const [language, change] = useState(lang);
  const [layout, setLayout] = useState("full");
  const [denied, deny] = useState(false);
  return (
    <div
      className="play-controls"
      id="preview"
      data-section={zh ? "预览" : "Preview"}
    >
      <div className="actions">
        <div className="tabs">
          {[zh ? "桌面" : "Desktop", zh ? "手机" : "Phone"].map((v, i) => (
            <button
              key={v}
              onClick={() => resize(!!i)}
              aria-pressed={!!i === phone}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="tabs">
          {[zh ? "浅色" : "Light", zh ? "深色" : "Dark"].map((v, i) => (
            <button
              key={v}
              onClick={() => theme(!!i)}
              aria-pressed={!!i === dark}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      <div
        className="sample-border"
        data-theme={dark ? "dark" : "light"}
        data-layout={layout}
        data-mobile={phone}
      >
        <SignInDemo
          key={String(denied)}
          lang={language}
          initial={denied ? "denied" : "choose"}
        />
      </div>
      <div className="tabs">
        {["full", "compact", "borderless"].map((v, i) => (
          <button
            key={v}
            aria-pressed={layout === v}
            onClick={() => setLayout(v)}
          >
            {
              (zh
                ? ["完整", "紧凑", "无边框"]
                : ["Full", "Compact", "Borderless"])[i]
            }
          </button>
        ))}
      </div>
      <div className="actions">
        <label>
          {zh ? "预览语言" : "Preview language"}{" "}
          <select
            value={language}
            onChange={(e) => change(e.target.value as Lang)}
          >
            <option value="zh">简体中文</option>
            <option value="en">English</option>
          </select>
        </label>
        <label>
          {zh ? "初始状态" : "Initial state"}{" "}
          <select
            value={Number(denied)}
            onChange={(e) => deny(e.target.value === "1")}
          >
            <option value="0">{zh ? "已有账户" : "Existing account"}</option>
            <option value="1">{zh ? "访问受限" : "Access denied"}</option>
          </select>
        </label>
      </div>
      <DocLink href={url(lang, "embedded")}>
        {zh ? "配置同页登录" : "Set up embedded sign-in"}
      </DocLink>
      <details>
        <summary>
          {zh
            ? "查看布局代码（开发版）"
            : "View layout code (development build)"}
        </summary>
        <Code lang={lang} compact title="React">
          {'<SignInCard mode="embedded" layout="' +
            layout +
            '" theme="' +
            (dark ? "dark" : "light") +
            '" locale="' +
            (language === "zh" ? "zh-CN" : "en") +
            '" />'}
        </Code>
      </details>
    </div>
  );
}
