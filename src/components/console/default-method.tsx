"use client";

import { ArrowRight } from "lucide-react";
import { useRef, useState } from "react";
import { MethodChoices } from "@/components/method-choices";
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
import { type Method, methodName } from "@/components/verification";
import { type ApiIssue, explain, Loading, Notice, useResource } from "@/components/workspace";
import { Panel } from "./blocks";
import { useAdmin } from "./proof";

type DefaultSetting = { platformDefault: Method; version: number };
export function DefaultMethod() {
  const { revision, execute, actionPending } = useAdmin();
  const resource = useResource<DefaultSetting>("admin/verification", revision);
  const [draft, setDraft] = useState<DefaultSetting>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<ApiIssue>();
  const [saved, setSaved] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const { data, refreshing, retry } = resource;
  const stale =
    !!error && (!error.status || error.status >= 500 || [409, 412].includes(error.status));
  function close() {
    setDraft(undefined);
    setError(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function submit() {
    if (
      !data ||
      !draft ||
      checking ||
      actionPending ||
      refreshing ||
      stale ||
      draft.version !== data.version ||
      draft.platformDefault === data.platformDefault
    )
      return;
    setChecking(true);
    setError(undefined);
    execute<DefaultSetting>({
      path: "verification",
      method: "PUT",
      body: { platformDefault: draft.platformDefault },
      version: draft.version,
      summary: `将平台默认验证方式改为「${methodName[draft.platformDefault]}」。用户已设置的首选方式保持不变。`,
      accept: "验证并保存",
      onCancel: () => {
        setChecking(false);
        requestAnimationFrame(() => save.current?.focus({ preventScroll: true }));
      },
      onError: (issue) => {
        setChecking(false);
        setError(issue);
      },
      onSuccess: () => {
        setChecking(false);
        setSaved(true);
        close();
        retry();
      },
    });
  }
  return (
    <Panel title="双重验证">
      <Loading
        {...resource}
        skeleton={
          <>
            <p>
              <Placeholder />
            </p>
            <Placeholder className="sk-sub" />
          </>
        }
      >
        {data && !resource.error && (
          <>
            <p>
              平台默认使用{methodName[data.platformDefault]}。用户在个人中心设置的首选方式优先。
            </p>
            <button
              type="button"
              className="verification-link"
              disabled={refreshing || actionPending}
              ref={trigger}
              onClick={() => {
                setDraft(data);
                setSaved(false);
              }}
            >
              设置默认方式
              <ArrowRight aria-hidden="true" />
            </button>
            {saved && !refreshing && <p role="status">默认验证方式已保存。</p>}
            {draft && !checking && (
              <Dialog
                open
                onOpenChange={(open) => {
                  if (!open) close();
                }}
              >
                <DialogContent className="adm-dialog verification-settings" showCloseButton={false}>
                  <DialogHeader>
                    <DialogTitle>默认验证方式</DialogTitle>
                    <DialogDescription>
                      只对跟随平台默认方式的用户生效。未绑定安全密钥的用户仍可用一次性密码验证。
                    </DialogDescription>
                  </DialogHeader>
                  <form
                    className="verification-preference"
                    method="post"
                    onSubmit={(event) => {
                      event.preventDefault();
                      submit();
                    }}
                  >
                    <MethodChoices
                      value={draft.platformDefault}
                      change={(method) => {
                        if (method !== "Default") setDraft({ ...draft, platformDefault: method });
                      }}
                    />
                    {error && (
                      <Notice
                        danger
                        message={
                          !error.status || error.status >= 500
                            ? "保存结果尚未确认，请先刷新核对。"
                            : explain(error)
                        }
                      />
                    )}
                    {draft.version !== data.version && (
                      <Notice danger message="平台设置已变更，请刷新后重新核对。" />
                    )}
                    <DialogFooter>
                      <Button type="button" variant="secondary" onClick={close}>
                        取消
                      </Button>
                      {stale || draft.version !== data.version ? (
                        <Button
                          type="button"
                          onClick={() => {
                            close();
                            retry();
                          }}
                        >
                          刷新设置
                        </Button>
                      ) : (
                        <Button
                          ref={save}
                          type="submit"
                          disabled={
                            actionPending ||
                            refreshing ||
                            draft.platformDefault === data.platformDefault
                          }
                        >
                          保存设置
                        </Button>
                      )}
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </>
        )}
      </Loading>
    </Panel>
  );
}
