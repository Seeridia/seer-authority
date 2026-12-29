"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Brand } from "@/components/brand";
import { Panel } from "./blocks";

export type Choices = {
  layout: "full" | "compact" | "borderless";
  theme: "light" | "dark";
  locale: "zh-CN" | "en";
};
function Options<T extends string>({
  label,
  items,
  value,
  select,
}: {
  label: string;
  items: [T, string][];
  value: T;
  select: (v: T) => void;
}) {
  return (
    <fieldset aria-label={label} className="sa-options">
      {items.map(([key, name]) => (
        <button type="button" key={key} aria-pressed={key === value} onClick={() => select(key)}>
          {name}
        </button>
      ))}
    </fieldset>
  );
}
export function Preview({
  choices,
  change,
  navigate,
  name,
  embedded,
}: {
  choices: Choices;
  change: (next: Choices) => void;
  navigate: (i: number) => void;
  name: string;
  embedded: boolean;
}) {
  const [device, size] = useState("desktop");
  const [state, set] = useState("known");
  const [compare, toggle] = useState(false);
  const { layout, theme, locale } = choices;
  const cn = locale === "zh-CN";
  const layouts: [Choices["layout"], string][] = [
    ["full", "完整"],
    ["compact", "紧凑"],
    ["borderless", "无边框"],
  ];
  function example(kind: Choices["layout"]) {
    return (
      <div className="sa-demo-card" key={kind} data-layout={kind} lang={locale}>
        <Brand size="compact" />
        {state === "known" ? (
          <button className="sa-demo-account" type="button" onClick={() => set("choose")}>
            <span>林</span>
            <strong>
              {cn ? "林舟" : "Lin Zhou"}
              <small>@lin.zhou</small>
            </strong>
            <ChevronRight aria-hidden size={16} />
          </button>
        ) : (
          <strong role="status">
            {state === "denied"
              ? (cn ? "此账户无法访问 " : "This account can’t access ") + name
              : state === "done"
                ? (cn ? "已登录 " : "Signed in to ") + name
                : cn
                  ? "选择账户"
                  : "Choose an account"}
          </strong>
        )}
        <button
          className="sa-demo-cta"
          type="button"
          onClick={() => set(state === "known" ? "done" : "known")}
        >
          {state === "known"
            ? cn
              ? "继续"
              : "Continue"
            : state === "done"
              ? cn
                ? "重新预览"
                : "Restart preview"
              : state === "choose"
                ? cn
                  ? "使用林舟的账户"
                  : "Continue as Lin Zhou"
                : cn
                  ? "切换账户"
                  : "Switch account"}
        </button>
      </div>
    );
  }
  return (
    <div className="sa-split sa-preview">
      <div className="sa-stack">
        <div className="sa-preview-header">
          <Options
            label="设备"
            items={[
              ["desktop", "桌面"],
              ["phone", "手机"],
            ]}
            value={device}
            select={size}
          />
          <Options
            label="配色"
            items={[
              ["light", "浅色"],
              ["dark", "深色"],
            ]}
            value={theme}
            select={(theme) => change({ ...choices, theme })}
          />
        </div>
        <div className="sa-stage" data-device={device} data-tone={theme}>
          <Options
            label="布局"
            items={layouts}
            value={layout}
            select={(layout) => {
              toggle(false);
              change({ ...choices, layout });
            }}
          />
          {compare
            ? layouts.map(([kind, label]) => (
                <div className="sa-compare" key={kind}>
                  <span>{label}</span>
                  {example(kind)}
                </div>
              ))
            : example(layout)}
          <small>{device === "desktop" ? "410" : "320"} px</small>
        </div>
      </div>
      <div className="sa-stack">
        <Panel title="预览设置">
          <strong>语言</strong>
          <Options
            label="语言"
            items={[
              ["zh-CN", "简体中文"],
              ["en", "English"],
            ]}
            value={locale}
            select={(locale) => change({ ...choices, locale })}
          />
          <strong>状态</strong>
          <Options
            label="状态"
            items={[
              ["known", "已有账户"],
              ["denied", "访问受限"],
            ]}
            value={state}
            select={set}
          />
          <div className="sa-demo-links">
            <button type="button" onClick={() => navigate(2)}>
              {embedded ? "查看同页登录配置" : "查看回调地址"}
            </button>
            <button type="button" aria-pressed={compare} onClick={() => toggle(!compare)}>
              {compare ? "返回单个预览" : "比较三种布局"}
            </button>
            <button type="button" onClick={() => navigate(4)}>
              查看安装代码
            </button>
          </div>
        </Panel>
        <div className="sa-demo-links">
          <a download="seer.svg" href="/visuals/flower.svg">
            下载 SEER 标志
          </a>
          <a href="https://authority-docs.seeridia.top/components/#brand">获取品牌资源</a>
          <button type="button" onClick={() => navigate(1)}>
            返回接入方式
          </button>
        </div>
      </div>
    </div>
  );
}
