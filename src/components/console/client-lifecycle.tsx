"use client";
import { CircleHelp } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { when } from "@/components/workspace";
import {
  type ClientGroup,
  clientGroupName,
  clientIdentity,
  deliveryStatus,
} from "./application-model";
import { CopyValue } from "./blocks";
import { Details, Task } from "./common";
import type { Client } from "./model";
import { useAdmin } from "./proof";
import { canToggle, docs, type setupChecks } from "./setup-model";

function clientTarget(item: Client) {
  return `「${item.name || item.application || "未命名应用"}」`;
}

function clientDetails(item: Client, groups?: ClientGroup[]): [string, ReactNode][] {
  const group = item.group && clientGroupName(groups, item.group);
  return [
    ["应用标识", item.application || "未登记"],
    [
      "客户端 ID",
      <code key="id" className="wrap-anywhere">
        {item.id}
      </code>,
    ],
    ["环境", item.environment || "未登记"],
    [
      "回调地址",
      item.redirectUris.length
        ? item.redirectUris.map((uri) => (
            <code className="block wrap-anywhere" key={uri}>
              {uri}
            </code>
          ))
        : "未登记",
    ],
    [
      "登记要求",
      item.purpose === "admin"
        ? `严格登录 · ${group || "未指定权限组"} · 须验证邮箱并启用 TOTP`
        : "普通登录",
    ],
  ];
}

export function DeliveryAction({
  item,
  config,
  receipt,
}: {
  item: Client;
  config: string;
  receipt: () => void;
}) {
  return deliveryStatus(item).rotate ? (
    <a href={`${config}#client-credentials`}>前往轮换凭据</a>
  ) : (
    <button type="button" onClick={receipt}>
      查看交付记录
    </button>
  );
}

export function DeliveryInstructions({ item }: { item: Client }) {
  const expires = item.approvalExpiresAt;
  if (item.delivery !== "pending" || !item.operationId) return null;
  if (item.credentialIssue === "registration_changed")
    return <p role="status">{deliveryStatus(item).issue}</p>;
  if (item.credentialIssue)
    return (
      <div className="adm-label">
        <strong>
          {item.credentialIssue === "approval_changed" ? "审批条件已变更" : "交付审批已过期"}
        </strong>
        <p>
          请先与接收方核对操作编号和文件。终止交付会停用应用并撤销现有授权，请与运维人员确认影响后再处理。
        </p>
        <a
          className="adm-link"
          href={`${docs}manage/#delivery-recovery`}
          target="_blank"
          rel="noreferrer"
        >
          查看终止交付和重新申请步骤
        </a>
      </div>
    );
  return (
    <div className="adm-label">
      {expires && <small>审批有效至 {when(expires)}</small>}
      <strong>{item.requiresReadback ? "用原文件核对交付" : "在中心主机交付到私有目录"}</strong>
      <CopyValue
        label={item.requiresReadback ? "复制核对命令" : "复制交付命令"}
        value={`npm run client:credentials -- ${item.requiresReadback ? "reconcile" : "issue"} ${item.operationId} /absolute/private/client.json`}
      />
      <small>将示例路径替换为接收方的私有文件路径，目录权限须为 0700。完成后刷新状态。</small>
    </div>
  );
}
export function Receipt({ item, close }: { item: Client; close: () => void }) {
  const { refresh } = useAdmin();
  const [help, setHelp] = useState(false);
  const status = deliveryStatus(item);
  return (
    <Task
      open
      close={close}
      title="凭据交付记录"
      description={`${clientTarget(item)}的凭据仅交付给指定接收方。控制台不显示密钥。`}
    >
      <Details
        items={[
          [
            "交付状态",
            <span key="state" role="status">
              {status.label}
            </span>,
          ],
          ["最近交付", item.lastDeliveryAt ? when(item.lastDeliveryAt) : "暂无记录"],
          ["上次轮换", item.lastRotationAt ? when(item.lastRotationAt) : "暂无记录"],
          ...clientDetails(item),
          [
            "访问范围",
            <a key="access" className="adm-link" href={`/admin/clients/${item.id}?tab=access`}>
              查看已发布的策略
            </a>,
          ],
        ]}
      />
      {item.operationId && (
        <div className="adm-label">
          <strong>操作编号</strong>
          <CopyValue label="复制操作编号" value={item.operationId} />
        </div>
      )}
      <DeliveryInstructions item={item} />
      {(status.rotate ||
        (item.delivery === "pending" && !item.credentialIssue && !item.configured)) && (
        <p>{status.issue}</p>
      )}
      <button
        type="button"
        className="adm-link"
        aria-expanded={help}
        onClick={() => setHelp(!help)}
      >
        <CircleHelp />
        交付遇到问题
      </button>
      {help && <p>请与指定接收方核对交付文件和操作编号。确认结果前，请勿重复申请轮换。</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          返回
        </Button>
        <Button onClick={refresh}>刷新状态</Button>
      </DialogFooter>
    </Task>
  );
}

type ReviewTarget = { item: Client; groups?: ClientGroup[]; scope: string };

export function ClientReview({ item, groups, scope }: ReviewTarget) {
  const access = item.purpose !== "admin" && item.requiresMfa ? `${scope} · 需双重验证` : scope;
  return <Details items={[...clientDetails(item, groups), ["访问范围", access]]} />;
}

export function ClientToggle({
  item,
  groups,
  scope,
  disabled,
  issues,
}: ReviewTarget & {
  disabled: boolean;
  issues: ReturnType<typeof setupChecks>;
}) {
  const { confirm, actionPending } = useAdmin();
  const target = clientTarget(item);
  const path = `clients/${item.id}`;
  function toggle() {
    confirm({
      title: item.enabled ? "停用应用？" : "启用应用？",
      summary: item.enabled
        ? `${target}将无法获取新授权。现有授权将被撤销，应用会话在下次复核时失效。`
        : `${target}将在以下地址接收登录结果。访问权限由已发布的策略决定。`,
      accept: item.enabled ? "确认停用" : "确认启用",
      verificationTarget: clientIdentity(item),
      review: <ClientReview item={item} groups={groups} scope={scope} />,
      path,
      method: "PATCH",
      version: item.version,
      body: { enabled: !item.enabled },
      danger: item.enabled,
      success: item.enabled
        ? "应用已停用。"
        : "应用已启用。请从应用完成一次登录，确认后端已识别会话。",
    });
  }

  return (
    <Button
      variant={item.enabled ? "outline" : "default"}
      disabled={disabled || actionPending || !canToggle(item, issues)}
      onClick={toggle}
    >
      {item.enabled ? "停用应用" : "启用应用"}
    </Button>
  );
}
