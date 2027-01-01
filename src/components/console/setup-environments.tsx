"use client";

import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Panel } from "./blocks";
import { type ClientDraft, environmentOptions, newEnvironment } from "./client-form";
import { Details, Status } from "./common";
import { type Apps, type Client, distinctLabel } from "./model";
import styles from "./setup.module.css";
import {
  backs,
  fronts,
  modes,
  type SetupChoices,
  type SetupCopy,
  settingsPath,
  usesSdk,
} from "./setup-model";

const layoutNames = { full: "完整", compact: "紧凑", borderless: "无边框" };

function callbackHost(item: Client) {
  return item.redirectUris[0] && URL.parse(item.redirectUris[0])?.host;
}

function EnvironmentLabel({ item }: { item: Client }) {
  return (
    <span className={styles.envLabel}>
      <strong>{item.environment}</strong>
      <small>
        {callbackHost(item)}
        <bdi>{item.id}</bdi>
      </small>
    </span>
  );
}

export function Environments({
  item,
  apps,
  choices,
  refreshing,
  select,
  register,
}: {
  item: Client;
  apps: Apps;
  choices: SetupChoices;
  refreshing: boolean;
  select: (id: string, copy?: SetupCopy) => void;
  register: (draft: ClientDraft, copy?: SetupCopy) => void;
}) {
  const { others, preset, blocked } = environmentOptions(item, apps);
  const [destination, pick] = useState("");
  const [name, includeName] = useState(true);
  const [icon, includeIcon] = useState(true);
  const [login, includeLogin] = useState(true);
  const [framework, includeFramework] = useState(true);
  const [appearance, includeAppearance] = useState(false);
  const destinations = others.map(({ id, environment }) => ({ id, name: environment }));
  const target = others.find((client) => client.id === destination);
  const creating = !destination && !blocked;
  const copying = !!target || (creating && login);
  const copy = { framework, appearance };
  const config = settingsPath(item.id, "config", choices);
  function addEnvironment() {
    const draft = newEnvironment(item, { name, icon }, preset);
    if (login) register(draft, copy);
    else register(draft);
  }
  return (
    <div className={`sa-split ${styles.split}`}>
      <Panel title="应用环境">
        <div className={styles.environmentRows}>
          <div className={styles.envRow} aria-current="true">
            <EnvironmentLabel item={item} />
            <Status tone="info">当前环境</Status>
          </div>
          {others.map((client) => (
            <button
              type="button"
              className={styles.envRow}
              key={client.id}
              onClick={() => select(client.id)}
            >
              <EnvironmentLabel item={client} />
              <Status tone={client.enabled ? "success" : "muted"}>
                {client.enabled ? "已启用" : "未启用"}
              </Status>
              <ChevronRight size={16} aria-hidden />
            </button>
          ))}
        </div>
        {!others.length && <p>此应用目前只登记了一个客户端。</p>}
        {blocked && <p>{blocked}</p>}
      </Panel>
      {(!blocked || others.length > 0) && (
        <div className={styles.environmentAction}>
          <Panel title={destination ? "复制登录方式" : blocked ? "选择目标环境" : "添加环境"}>
            {others.length > 0 && (
              <label>
                复制到
                <select value={destination} onChange={(e) => pick(e.currentTarget.value)}>
                  <option value="">{blocked ? "请选择环境" : "新环境"}</option>
                  {destinations.map((client) => (
                    <option key={client.id} value={client.id}>
                      {distinctLabel(client, destinations)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {destination && !target && <p role="alert">目标环境已不可用，请重新选择。</p>}
            {target && <EnvironmentLabel item={target} />}
            {creating && (
              <div className={styles.prefill}>
                <Field orientation="horizontal">
                  <Checkbox id="env-name" checked={name} onCheckedChange={includeName} />
                  <FieldLabel htmlFor="env-name">显示名称</FieldLabel>
                </Field>
                {item.managed && item.iconPixels && (
                  <Field orientation="horizontal">
                    <Checkbox id="env-icon" checked={icon} onCheckedChange={includeIcon} />
                    <FieldLabel htmlFor="env-icon">应用图标</FieldLabel>
                  </Field>
                )}
                <Field orientation="horizontal">
                  <Checkbox id="env-login" checked={login} onCheckedChange={includeLogin} />
                  <FieldLabel htmlFor="env-login">登录方式</FieldLabel>
                </Field>
              </div>
            )}
            {copying && (
              <div className={styles.prefill}>
                <p>
                  来自 {item.environment} · {modes[choices.mode][0]}
                </p>
                {usesSdk(choices.mode) && (
                  <>
                    <Field orientation="horizontal">
                      <Checkbox
                        id="env-framework"
                        aria-describedby="env-framework-value"
                        checked={framework}
                        onCheckedChange={includeFramework}
                      />
                      <div>
                        <FieldLabel htmlFor="env-framework">框架与版本</FieldLabel>
                        <small id="env-framework-value">
                          {fronts[choices.front]} + {backs[choices.back]} · {choices.version}
                        </small>
                      </div>
                    </Field>
                    <Field orientation="horizontal">
                      <Checkbox
                        id="env-appearance"
                        aria-describedby="env-appearance-value"
                        checked={appearance}
                        onCheckedChange={includeAppearance}
                      />
                      <div>
                        <FieldLabel htmlFor="env-appearance">组件外观与语言</FieldLabel>
                        <small id="env-appearance-value">
                          {layoutNames[choices.layout]} ·{" "}
                          {choices.theme === "dark" ? "深色" : "浅色"} ·{" "}
                          {choices.locale === "en" ? "English" : "简体中文"}
                        </small>
                      </div>
                    </Field>
                  </>
                )}
              </div>
            )}
            {target && (
              <>
                <p>仅在此标签页生效，保留目标环境的接入步骤。已发布的配置不变。</p>
                <Button disabled={refreshing} onClick={() => select(target.id, copy)}>
                  复制并检查
                </Button>
              </>
            )}
            {creating && (
              <>
                <p>回调地址、嵌入来源、凭据与访问策略需独立配置。新环境默认停用。</p>
                <Button disabled={refreshing} onClick={addEnvironment}>
                  <Plus aria-hidden />
                  登记新环境
                </Button>
              </>
            )}
          </Panel>
        </div>
      )}
      <Panel title="当前配置" action={<a href={config}>查看接入配置</a>}>
        <Details
          items={[
            ["配置来源", item.managed ? "控制台登记" : "部署预设"],
            ["状态", `${item.enabled ? "已启用" : "未启用"} · v${item.version}`],
            ["回调地址", item.redirectUris.join("、")],
            ["授权范围", item.scopes?.join(" ")],
            ["登录要求", item.purpose === "admin" ? "严格登录" : "普通登录"],
          ]}
        />
        {!item.managed && <p>登录要求、授权范围和可选回调地址由部署预设指定。</p>}
        {item.managed && apps.registrationLimits && (
          <p>此站点统一管理登录要求，环境固定为 {apps.registrationLimits.environment}。</p>
        )}
      </Panel>
    </div>
  );
}
