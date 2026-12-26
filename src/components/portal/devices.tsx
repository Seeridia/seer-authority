"use client";

import { type FormEvent, useState } from "react";
import { CredentialProof, Issue, problem } from "@/components/identity-ui";
import { Button } from "@/components/ui/button";
import { ApiIssue, api, Loading, Notice, useResource } from "@/components/workspace";
import { AppIcon } from "./applications";
import { fullTime, Icon, Panel, Row, StatusBadge, shortTime, Task, TaskActions } from "./common";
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
    const form = event.currentTarget;
    setBusy(true);
    setIssue("");
    try {
      await api(
        others
          ? "me/logout-others"
          : `me/sessions/${target.device.id}${app ? `/apps/${encodeURIComponent(app.id)}` : ""}`,
        {
          method: others ? "POST" : "DELETE",
          version: profile.context,
          body: Object.fromEntries(new FormData(form)),
        },
      );
      refresh();
    } catch (error) {
      const status = error instanceof ApiIssue ? error.status : 0;
      setIssue(problem(status));
      setUnknown(!status || status >= 500);
      setBusy(false);
    } finally {
      form.reset();
    }
  }
  return (
    <Task
      icon={app ? "book-dialog" : others ? "devices-dialog" : "exit-dialog"}
      title={app ? `退出 ${app.name}？` : others ? "退出其他设备？" : "退出这台设备？"}
      close={close}
      busy={busy}
      description={
        app
          ? `仅结束所选设备上 ${app.name} 的访问，其他应用和资料授权不受影响。`
          : others
            ? "本机保持登录。以下设备上的 SEER 会话和关联应用的访问将结束。"
            : "这台设备上的 SEER 会话和关联应用的访问将结束。其他设备不受影响。"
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
          <p>请先通过原来的登录方式重新登录，或设置密码后继续。</p>
          <Button nativeButton={false} render={<a href="/account/security?edit=password" />}>
            设置密码
          </Button>
        </>
      ) : (
        <form method="post" onSubmit={submit}>
          {!unknown && (!passwordless || profile.mfa) && (
            <CredentialProof
              mfa={profile.mfa}
              passwordless={passwordless}
              recentGithub={profile.recentGithub}
            />
          )}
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
    </Task>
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
      {!resource.data || resource.error ? (
        <Loading {...resource} />
      ) : (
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
            {others.length ? rows(others) : <p>没有其他在线设备</p>}
          </Panel>
          {!!others.length && (
            <Button className="ac-mobile" variant="outline" onClick={revoke}>
              退出其他设备
            </Button>
          )}
        </>
      )}
      {target && (
        <Retire
          profile={profile}
          target={target}
          close={() => setTarget(undefined)}
          refresh={() => {
            setNotice("已结束所选访问。应用本地退出状态尚未确认。");
            setTarget(undefined);
            resource.retry();
          }}
        />
      )}
    </>
  );
}
