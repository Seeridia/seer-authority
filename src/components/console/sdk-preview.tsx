"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Brand } from "@/components/brand";
import { currentSdkVersion } from "@/lib/sdk-version";
import { Panel } from "./blocks";
import styles from "./sdk-preview.module.css";
import setup from "./setup.module.css";
import { docs, type SetupChoices, type Stage } from "./setup-model";

export type Choices = Pick<SetupChoices, "layout" | "theme" | "locale">;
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
    <fieldset aria-label={label} className={styles.options}>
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
  config,
  origin,
}: {
  choices: SetupChoices;
  config: string;
  origin?: string;
  change: (next: Partial<Choices>) => void;
  navigate: (step: Stage) => void;
  name: string;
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
      <div className={styles.card} key={kind} data-layout={kind} lang={locale}>
        <Brand size="compact" />
        {kind === "full" && (
          <div className={styles.fullTitle}>
            <strong>
              {cn ? "登录 " : "Sign in to "}
              {name}
            </strong>
            {origin && <small>{origin}</small>}
          </div>
        )}
        {state === "known" ? (
          <button className={styles.account} type="button" onClick={() => set("choose")}>
            <span>{cn ? "林" : "L"}</span>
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
          className={styles.continueButton}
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
        {kind === "full" && state === "known" && (
          <button className={styles.other} type="button" onClick={() => set("choose")}>
            {cn ? "使用其他账户" : "Use another account"}
          </button>
        )}
      </div>
    );
  }
  return (
    <div
      className={`sa-split ${compare ? "" : setup.split} ${styles.preview}`}
      data-compare={compare}
    >
      <div className={`sa-stack ${styles.stagePanel}`}>
        <div className={styles.header}>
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
            select={(theme) => change({ theme })}
          />
        </div>
        <div className={styles.stage} data-device={device} data-tone={theme}>
          <Options
            label="布局"
            items={layouts}
            value={layout}
            select={(layout) => {
              toggle(false);
              change({ layout });
            }}
          />
          {compare ? (
            <div className={styles.comparison}>
              {layouts.map(([kind, label]) => (
                <div key={kind}>
                  <button
                    type="button"
                    aria-pressed={layout === kind}
                    onClick={() => {
                      change({ layout: kind });
                      toggle(false);
                    }}
                  >
                    {label} ·{" "}
                    {
                      { full: "独立登录页", compact: "评论区或弹窗", borderless: "宿主已有容器" }[
                        kind
                      ]
                    }
                  </button>
                  {example(kind)}
                </div>
              ))}
            </div>
          ) : (
            example(layout)
          )}
          <small>
            {layout === "borderless" && !compare && "容器由宿主页面提供 · "}
            最大宽度 {device === "desktop" ? "410" : "320"} px
          </small>
        </div>
      </div>
      <div className="sa-stack">
        <Panel title="预览设置">
          <p>预览使用示例账户，不会发起真实登录。</p>
          {choices.version !== currentSdkVersion && (
            <p>SDK {choices.version} 不支持布局和配色参数，这两项仅供预览。</p>
          )}
          <strong>语言</strong>
          <Options
            label="语言"
            items={[
              ["zh-CN", "简体中文"],
              ["en", "English"],
            ]}
            value={locale}
            select={(locale) => change({ locale })}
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
          <div className={styles.previewLinks}>
            <a
              href={
                config + (choices.mode === "embedded" ? "#client-embedding" : "#client-callbacks")
              }
            >
              {choices.mode === "embedded" ? "配置同页登录" : "查看回调地址"}
            </a>
            <button type="button" aria-pressed={compare} onClick={() => toggle(!compare)}>
              {compare ? "返回单个预览" : "比较三种布局"}
            </button>
            <button type="button" onClick={() => navigate("connect")}>
              查看安装代码
            </button>
          </div>
        </Panel>
        <div className={styles.resources}>
          <a download="seer.svg" href="/visuals/flower.svg">
            下载 SEER 标志
          </a>
          <a
            target="_blank"
            rel="noreferrer"
            href={`${docs}components/?version=${choices.version}#brand`}
          >
            获取品牌资源
          </a>
          <button type="button" onClick={() => navigate("method")}>
            返回接入方式
          </button>
        </div>
      </div>
    </div>
  );
}
