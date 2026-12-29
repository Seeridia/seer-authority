"use client";

import { type FormEvent, useState } from "react";
import { Issue, problem } from "@/components/identity-ui";
import { PersonalTask, usePersonalProof } from "@/components/personal-proof";
import { Button } from "@/components/ui/button";
import { VerificationIssue } from "@/components/verification";
import { ApiIssue, api, Loading, Notice, useResource } from "@/components/workspace";
import { AppIcon } from "./applications";
import {
  AccountRows,
  fullTime,
  Icon,
  Panel,
  Row,
  StatusBadge,
  shortTime,
  TaskActions,
} from "./common";
import type { Device, DeviceApp, Profile } from "./sections";

type Target = { device: Device; app?: DeviceApp } | { others: Device[] };
function Retire({
  profile,
  target,
  close,
  refresh,
}: {
  profile: Profile;
  target: Target;
  close: () => void;
  refresh: () => void;
}) {
  const approval = usePersonalProof(profile);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [unknown, setUnknown] = useState(false);
  const others = "others" in target;
  const devices = others ? target.others : [target.device];
  const app = others ? undefined : target.app;
  const passwordless = !profile.password;
  const recent = profile.recentGithub || profile.recentEmail;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || unknown) return;
    const path = others
      ? "me/logout-others"
      : `me/sessions/${target.device.id}${app ? `/apps/${encodeURIComponent(app.id)}` : ""}`;
    setIssue("");
    approval.confirm({
      path,
      body: {},
      version: profile.context,
      summary: others
        ? `退出本机以外的所有设备（当前列出 ${devices.length} 台），并结束这些设备上关联应用的访问。`
        : app
          ? `仅结束 ${target.device.label} 上 ${app.name} 的访问。其他应用和资料授权不受影响。`
          : `在 ${target.device.label} 上退出 SEER，并结束这台设备上关联应用的访问。`,
      accept: "验证并退出",
      perform: async (body) => {
        setBusy(true);
        try {
          await api(path, { method: others ? "POST" : "DELETE", version: profile.context, body });
          refresh();
        } catch (error) {
          const status = error instanceof ApiIssue ? error.status : 0;
          setBusy(false);
          if (status === 403 && (profile.password || profile.mfa))
            throw new VerificationIssue(problem(status));
          setIssue(problem(status));
          setUnknown(!status || status >= 500);
        }
      },
    });
  }
  return (
    <PersonalTask
      approval={approval}
      icon={app ? "book-dialog" : others ? "devices-dialog" : "exit-dialog"}
      title={app ? `退出 ${app.name}？` : others ? "退出其他设备？" : "退出这台设备？"}
      close={close}
      busy={busy}
      description={
        app
          ? `只结束这台设备上 ${app.name} 的访问，应用内可能仍保持登录。其他设备、其他应用和资料授权均不受影响。`
          : others
            ? "本机保持登录。其他所有设备都将退出 SEER，关联应用的访问也会结束。应用内可能仍保持登录。"
            : "这台设备将退出 SEER 并结束对关联应用的访问。应用内可能仍保持登录。其他设备不受影响。"
      }
    >
      <dl className="ac-properties">
        {devices.map((device) => (
          <div key={device.id}>
            <dt>
              {device.label} · {fullTime(device.createdAt)}
            </dt>
            <dd>{app?.name || device.apps.map((a) => a.name).join("、") || "无关联应用"}</dd>
          </div>
        ))}
      </dl>
      {passwordless && !recent ? (
        <>
          <p>
            请用已关联的 GitHub 账户或邮箱验证码重新登录，在 5 分钟内完成操作。也可以先设置密码。
          </p>
          <Button nativeButton={false} render={<a href="/account/security?edit=password" />}>
            设置密码
          </Button>
        </>
      ) : (
        <form method="post" onSubmit={submit}>
          <Issue message={issue} />
          {unknown ? (
            <Button type="button" variant="outline" onClick={() => location.reload()}>
              刷新设备列表
            </Button>
          ) : (
            <TaskActions cancel={close} label={app ? `退出 ${app.name}` : "确认退出"} busy={busy} />
          )}
        </form>
      )}
    </PersonalTask>
  );
}

export function Devices({
  profile,
  logout,
}: {
  profile: Profile;
  logout: (device: Device) => void;
}) {
  const resource = useResource<{ items: Device[] }>("me/sessions");
  const [target, setTarget] = useState<Target>();
  const [notice, setNotice] = useState("");
  const devices = resource.data?.items ?? [];
  const current = devices.filter((d) => d.current);
  const others = devices.filter((d) => !d.current);
  function rows(list: Device[]) {
    return (
      <div className="ac-rows">
        {list.map((device) => (
          <div key={device.id} className="ac-device">
            <Row
              icon={
                <Icon
                  name={
                    /iOS|Android/.test(device.label)
                      ? "phone"
                      : device.label.includes("Windows")
                        ? "monitor"
                        : "laptop"
                  }
                />
              }
              tone={device.current ? "success" : "info"}
              title={device.label}
              detail={`${shortTime(device.createdAt)} 登录 · ${device.apps.length} 个应用`}
              trailing={device.current ? <StatusBadge>本机</StatusBadge> : undefined}
              onClick={() => (device.current ? logout(device) : setTarget({ device }))}
            />
            {device.apps.map((app) => (
              <Row
                key={app.id}
                title={app.name}
                icon={<AppIcon application={app.application} />}
                detail={`${shortTime(app.createdAt)} 访问`}
                trailing={<StatusBadge tone="info">退出应用</StatusBadge>}
                onClick={() => setTarget({ device, app })}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }
  const revoke = () => setTarget({ others });
  return (
    <>
      <h1>设备与会话</h1>
      {notice && <Notice message={notice} />}
      <Loading
        {...resource}
        skeleton={
          <>
            <Panel title="当前设备" className="ac-device-panel">
              <AccountRows count={1} badge />
            </Panel>
            <Panel title="其他设备" className="ac-device-panel">
              <AccountRows />
            </Panel>
          </>
        }
      >
        {resource.data && !resource.error && (
          <>
            <Panel title="当前设备" className="ac-device-panel">
              {rows(current)}
            </Panel>
            <Panel
              title="其他设备"
              className="ac-device-panel"
              action={
                !!others.length && (
                  <button className="ac-link" type="button" onClick={revoke}>
                    退出其他设备
                  </button>
                )
              }
            >
              {others.length ? rows(others) : <p>没有其他已登录的设备</p>}
            </Panel>
            {!!others.length && (
              <Button className="ac-mobile" variant="outline" onClick={revoke}>
                退出其他设备
              </Button>
            )}
          </>
        )}
      </Loading>
      {target && (
        <Retire
          profile={profile}
          target={target}
          close={() => setTarget(undefined)}
          refresh={() => {
            setNotice("已结束所选访问。无法确认应用内是否已退出。");
            setTarget(undefined);
            resource.retry();
          }}
        />
      )}
    </>
  );
}
