"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Placeholder } from "@/components/ui/skeleton";
import { api, explain, Loading, Notice, useResource } from "@/components/workspace";
import { CopyValue, Panel } from "./blocks";
import { useAdmin } from "./proof";

type Mode = "active" | "planned" | "emergency";
type Item = {
  id: string;
  label: string;
  revision: string;
  version: number;
  enabled: boolean;
  status: "ready" | "incomplete" | "invalid" | "reserved";
  mode: Mode | "disabled";
  test: "none" | "pending" | "passed" | "failed";
  tested: boolean;
  callback: string;
  affected: number;
  dependent: number;
  sessions: number;
  unknown: number;
  allowed: string[] | null;
  excluded: string[];
};
type Directory = { items: Item[]; clients: { clientId: string; name: string | null }[] };
const labels = {
  active: "已启用",
  planned: "已下线",
  emergency: "已紧急停用",
  disabled: "尚未启用",
  incomplete: "缺少凭据",
  reserved: "预留接口",
  invalid: "配置无效",
};
const tests = { none: "未测试", passed: "测试通过", pending: "等待授权", failed: "测试未通过" };
const change = (ids: string[], id: string, on: boolean) =>
  on ? [...new Set([...ids, id])] : ids.filter((other) => other !== id);
const permits = (c: Item, id: string) =>
  c.enabled && (!c.allowed || c.allowed.includes(id)) && !c.excluded.includes(id);

export function LoginConnections({ clientId }: { clientId?: string }) {
  const { revision, admin, execute, actionPending } = useAdmin();
  const resource = useResource<Directory>("admin/connections", revision);
  const { data, retry, refreshing } = resource;
  const [draft, setDraft] = useState<Item>();
  const [message, notify] = useState("");
  const [error, warn] = useState("");
  const [testing, setTesting] = useState(false);
  const disabled = actionPending || refreshing || testing;
  async function test(c: Item) {
    const popup = window.open("about:blank", "_blank", "popup,width=540,height=700");
    if (!popup) {
      warn("请允许弹窗后重新测试。");
      return;
    }
    popup.opener = null;
    setTesting(true);
    warn("");
    try {
      const { location } = await api<{ location: string }>("admin/connections/test", {
        method: "POST",
        formContext: admin.formContext,
        body: { id: c.id, revision: c.revision },
      });
      popup.location.replace(location);
      notify("请在新窗口完成授权，再回来刷新测试结果。测试不会登录或关联账号。");
      retry();
    } catch (e) {
      popup.close();
      warn(explain(e));
    } finally {
      setTesting(false);
    }
  }
  function submit(c: Item, mode: Mode) {
    if (!data || disabled) return;
    const original = data.items.find((row) => row.id === c.id);
    if (!original || original.version !== c.version || original.revision !== c.revision) {
      warn("配置已更新，请刷新后重试。");
      return;
    }
    const affected = data.clients.filter(
      (row) =>
        permits(original, row.clientId) !==
        permits({ ...c, enabled: mode === "active" }, row.clientId),
    );
    const scope = affected.length
      ? "可用范围变更涉及 " + affected.map((a) => a.name || a.clientId).join("、") + "。"
      : "现有应用的可用范围保持不变。";
    const summary =
      mode === "active"
        ? `保存 ${c.label} 登录设置。${scope}`
        : mode === "planned"
          ? `下线 ${c.label}，保留现有会话至到期。已关联 ${c.affected} 人。${scope}`
          : `紧急停用 ${c.label}，撤销 ${c.sessions} 个来源会话和相关授权。另有 ${c.unknown} 个旧会话需要重新验证，${c.dependent} 人缺少备用方式。业务网站可能仍保留本地会话。`;
    warn("");
    notify("");
    setDraft(undefined);
    execute({
      path: "connections",
      method: "PUT",
      version: c.version,
      body: { id: c.id, revision: c.revision, mode, allowed: c.allowed, excluded: c.excluded },
      summary,
      accept: mode === "emergency" ? "验证并紧急停用" : "验证并保存",
      onCancel: () => {
        if (!clientId) setDraft(c);
      },
      onError: (e) => {
        warn(
          e.detail.code === "would_orphan"
            ? "仍有用户缺少备用方式，请先通知他们补充。"
            : e.detail.code === "test_required"
              ? "请先完成当前配置的授权测试。"
              : explain(e),
        );
        retry();
      },
      onSuccess: () => {
        notify("第三方登录设置已更新。");
        retry();
      },
    });
  }
  return (
    <Panel
      title="第三方登录"
      action={
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            notify("");
            warn("");
            retry();
          }}
        >
          刷新
        </Button>
      }
    >
      <p>
        {clientId
          ? "默认继承平台设置。可以在此应用关闭平台已开放的登录方式。"
          : "连接和凭据由部署环境提供。首次启用或更换配置后，请先完成授权测试。"}
      </p>
      <Loading {...resource} skeleton={<Placeholder className="sk-field" />}>
        {data && !resource.error && (
          <>
            {data.items.length === 0 && <p>部署环境尚未声明连接。</p>}
            {data.items.map((c) => {
              const allowed = clientId && c.enabled && (!c.allowed || c.allowed.includes(clientId));
              const off = !!clientId && c.excluded.includes(clientId);
              return (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-border border-t py-3"
                >
                  <div className="min-w-0">
                    <strong className="break-words">{c.label}</strong>
                    <p>
                      {clientId
                        ? allowed
                          ? off
                            ? "此应用已关闭"
                            : "跟随平台"
                          : "平台未开放"
                        : c.status === "ready"
                          ? labels[c.mode] + " · " + tests[c.test]
                          : labels[c.status]}
                    </p>
                  </div>
                  {clientId ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!allowed || disabled}
                      onClick={() =>
                        submit({ ...c, excluded: change(c.excluded, clientId, !off) }, "active")
                      }
                    >
                      {off ? "恢复继承" : "在此应用关闭"}
                    </Button>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {c.status === "ready" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={disabled}
                          onClick={() => test(c)}
                        >
                          测试授权
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={disabled}
                        onClick={() => setDraft(c)}
                      >
                        查看设置
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
            {draft && (
              <Dialog
                open
                onOpenChange={(open) => {
                  if (!open) setDraft(undefined);
                }}
              >
                <DialogContent className="adm-dialog max-h-[90dvh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{draft.label} 登录</DialogTitle>
                    <DialogDescription>
                      连接标识为 {draft.id}。请在上游登记下方完整回调地址。
                    </DialogDescription>
                  </DialogHeader>
                  <CopyValue value={draft.callback} />
                  {draft.status === "ready" ? (
                    <>
                      <fieldset className="grid gap-3">
                        <legend className="mb-2 font-medium">平台开放范围</legend>
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!draft.allowed}
                            onChange={(e) =>
                              setDraft({ ...draft, allowed: e.target.checked ? null : [] })
                            }
                          />
                          全部应用，包括未来新增的应用
                        </label>
                        {draft.allowed !== null &&
                          data.clients.map(({ clientId: id, name }) => (
                            <label key={id} className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={draft.allowed?.includes(id)}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    allowed: change(draft.allowed ?? [], id, e.target.checked),
                                  })
                                }
                              />
                              {name || id}
                              {draft.excluded.includes(id) ? "（此应用已关闭）" : ""}
                            </label>
                          ))}
                      </fieldset>
                      <p>
                        已有 {draft.affected} 人关联。其中 {draft.dependent}{" "}
                        人没有其他可用登录方式。两个停用选项都会保留绑定。
                      </p>
                      {draft.dependent > 0 && <p>计划下线前，请先让这些用户补充备用登录方式。</p>}
                      {!draft.enabled && !draft.tested && <p>请完成授权测试，刷新结果后再启用。</p>}
                    </>
                  ) : (
                    <p>
                      {draft.status === "reserved"
                        ? "本版本仅预留接口，暂不接受授权。"
                        : "请在部署环境核对连接声明和凭据，重新加载后再测试。"}
                    </p>
                  )}
                  <DialogFooter className="flex-wrap">
                    {draft.enabled && (
                      <Button
                        variant="outline"
                        disabled={disabled || draft.dependent > 0}
                        onClick={() => submit(draft, "planned")}
                      >
                        计划下线
                      </Button>
                    )}
                    {draft.status !== "reserved" &&
                      draft.mode !== "emergency" &&
                      (draft.enabled || draft.sessions > 0) && (
                        <Button
                          variant="destructive"
                          disabled={disabled}
                          onClick={() => submit(draft, "emergency")}
                        >
                          紧急停用
                        </Button>
                      )}
                    {draft.status === "ready" && (
                      <Button
                        disabled={disabled || (!draft.enabled && !draft.tested)}
                        onClick={() => submit(draft, "active")}
                      >
                        {draft.enabled ? "保存范围" : "启用登录"}
                      </Button>
                    )}
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
          </>
        )}
      </Loading>
      {message && <p role="status">{message}</p>}
      {error && <Notice danger message={error} />}
    </Panel>
  );
}
