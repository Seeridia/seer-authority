"use client";

import { ArrowRight, History, Laptop, LogOut, ShieldAlert, Smartphone, Unplug } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CredentialProof, Issue, problem } from "@/components/identity-ui";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { ApiIssue, api, Loading, Nothing, useResource } from "@/components/workspace";
import {
  Detail,
  fullTime,
  Note,
  PageHeader,
  Panel,
  Row,
  StatusBadge,
  shortTime,
  Task,
  TaskActions,
  Tile,
} from "./common";
import type { Device, Profile } from "./sections";

function DeviceIcon({ device }: { device: Device }) {
  return /iOS|Android/.test(device.label) ? (
    <Smartphone aria-hidden="true" />
  ) : (
    <Laptop aria-hidden="true" />
  );
}

export function DeviceSummary() {
  const resource = useResource<{ items: Device[] }>("me/sessions");
  return (
    <Panel
      title="在线设备"
      action={
        <a className="ac-link" href="/account/sessions">
          管理
        </a>
      }
    >
      {!resource.data ? (
        <Loading {...resource} />
      ) : !resource.data.items.length ? (
        <Nothing title="未找到在线设备" />
      ) : (
        <div>
          {resource.data.items
            .toSorted((a, b) => Number(b.current) - Number(a.current))
            .slice(0, 3)
            .map((item) => (
              <a key={item.id} href="/account/sessions" className="ac-device-summary">
                <DeviceIcon device={item} />
                <strong>{item.label}</strong>
                <span>{item.current ? "当前设备" : shortTime(item.createdAt)}</span>
              </a>
            ))}
        </div>
      )}
    </Panel>
  );
}

function DeviceDetails({
  device,
  close,
  retire,
}: {
  device: Device;
  close: () => void;
  retire: () => void;
}) {
  return (
    <Task title="设备详情" description="浏览器和系统信息由设备提供，仅供识别。" close={close}>
      <dl className="ac-properties">
        <div>
          <dt>登录设备</dt>
          <dd>{device.label}</dd>
        </div>
        <div>
          <dt>当前会话</dt>
          <dd>{device.current ? "本机" : "其他设备"}</dd>
        </div>
        <div>
          <dt>登录时间</dt>
          <dd>{fullTime(device.createdAt)}</dd>
        </div>
        <div>
          <dt>到期时间</dt>
          <dd>{fullTime(device.expiresAt)}</dd>
        </div>
      </dl>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
        <Button variant="destructive" onClick={retire}>
          {device.current ? "退出当前设备" : "退出此设备"}
        </Button>
      </DialogFooter>
    </Task>
  );
}

function Retire({
  target,
  profile,
  close,
  refresh,
}: {
  target: Device | "all";
  profile: Profile;
  close: () => void;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [done, setDone] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const all = target === "all";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || done || unknown || !profile.password) return;
    const form = event.currentTarget;
    setBusy(true);
    setIssue("");
    try {
      await api(all ? "me/logout-all" : `me/sessions/${encodeURIComponent(target.id)}`, {
        method: all ? "POST" : "DELETE",
        body: Object.fromEntries(new FormData(form)),
      });
      setDone(true);
    } catch (error) {
      const status = error instanceof ApiIssue ? error.status : 0;
      setIssue(problem(status));
      setUnknown(status === 0 || status >= 500);
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  if (done)
    return (
      <Task
        title={all ? "已退出所有设备" : "已退出所选设备"}
        description="身份中心已撤销会话。其他应用的本地退出状态尚未确认。"
        close={all ? undefined : refresh}
      >
        <Button onClick={() => (all ? location.replace("/sign-in") : refresh())}>
          {all ? "重新登录" : "返回设备列表"}
        </Button>
      </Task>
    );
  if (!profile.password)
    return (
      <Task
        title="请先设置登录密码"
        close={close}
        description="退出其他设备需要使用密码验证身份。你也可以单独退出当前设备。"
      >
        <Button nativeButton={false} render={<a href="/account/security?edit=password" />}>
          设置密码
        </Button>
      </Task>
    );
  return (
    <Task
      title={all ? "退出所有设备？" : "退出此设备？"}
      close={close}
      busy={busy}
      description={
        all
          ? "所有设备都会退出，包括当前设备。应用可能仍保留自己的会话。"
          : `将退出 ${target.label}（${fullTime(target.createdAt)} 登录）。应用下次复核时会要求重新登录。`
      }
    >
      <form method="post" onSubmit={submit}>
        {!unknown && <CredentialProof mfa={profile.mfa} />}
        <Issue message={issue} />
        {unknown ? (
          <Button type="button" variant="outline" onClick={() => location.reload()}>
            刷新设备列表
          </Button>
        ) : (
          <TaskActions cancel={close} label="确认退出" busy={busy} destructive />
        )}
      </form>
    </Task>
  );
}

export function Devices({ profile, logout }: { profile: Profile; logout: () => void }) {
  const resource = useResource<{ items: Device[] }>("me/sessions");
  const [details, setDetails] = useState<Device>();
  const [target, setTarget] = useState<Device | "all">();
  const current = resource.data?.items.find((item) => item.current);
  const others = resource.data?.items.filter((item) => !item.current) ?? [];
  const logoutAll = (
    <Button variant="outline" disabled={!current} onClick={() => setTarget("all")}>
      <LogOut aria-hidden="true" />
      退出所有设备
    </Button>
  );

  function deviceRow(item: Device) {
    const login = <time dateTime={item.createdAt}>{shortTime(item.createdAt)} 登录</time>;
    return (
      <div key={item.id}>
        <div className="ac-desktop ac-device">
          <Tile tone={item.current ? "info" : "neutral"}>
            <DeviceIcon device={item} />
          </Tile>
          <Detail title={item.label} detail={login} />
          {item.current && <StatusBadge>正在使用</StatusBadge>}
          <Button variant={item.current ? "outline" : "link"} onClick={() => setDetails(item)}>
            详情
          </Button>
          {!item.current && (
            <Button variant="outline" aria-label="退出此设备" onClick={() => setTarget(item)}>
              退出
            </Button>
          )}
        </div>
        <div className="ac-mobile">
          <Row
            icon={<DeviceIcon device={item} />}
            tone={item.current ? "info" : "neutral"}
            title={item.label}
            detail={login}
            trailing={item.current && <StatusBadge>本机</StatusBadge>}
            onClick={() => setDetails(item)}
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="设备"
        description="查看仍在使用 SEER 的设备。发现不认识的设备时，请立即结束那次登录。"
        action={logoutAll}
      />
      <div className="ac-columns ac-device-layout">
        <div className="ac-stack">
          {!resource.data ? (
            <Loading {...resource} />
          ) : !current ? (
            <Nothing title="未找到当前设备" hint="请刷新页面并重新登录。" />
          ) : (
            <>
              <h2 className="ac-mobile">当前设备</h2>
              <Panel className="ac-device-panel" title="当前设备">
                {deviceRow(current)}
                <dl className="ac-properties ac-desktop">
                  <div>
                    <dt>浏览器与系统</dt>
                    <dd>{current.label}</dd>
                  </div>
                  <div>
                    <dt>会话到期</dt>
                    <dd>{fullTime(current.expiresAt)}</dd>
                  </div>
                </dl>
              </Panel>
              <h2 className="ac-mobile">其他设备</h2>
              <Panel className="ac-device-panel" title="其他设备">
                {others.length ? (
                  <div className="ac-other-devices">{others.map(deviceRow)}</div>
                ) : (
                  <Nothing title="没有其他在线设备" />
                )}
              </Panel>
            </>
          )}
          <Note className="ac-mobile">不认识某台设备？请先退出该设备，再检查最近的登录活动。</Note>
          <Button
            className="ac-mobile"
            variant="outline"
            nativeButton={false}
            render={<a href="/account/activity" />}
          >
            <History aria-hidden="true" />
            查看账户活动
          </Button>
          <div className="ac-mobile ac-retire">{logoutAll}</div>
        </div>
        <aside className="ac-stack ac-desktop">
          <Panel className="ac-summary">
            <Tile tone="warning">
              <ShieldAlert />
            </Tile>
            <h2>不认识这台设备？</h2>
            <p>先退出该设备，再检查登录方式、最近的授权和账户活动。</p>
            <Button variant="outline" nativeButton={false} render={<a href="/account/activity" />}>
              <History aria-hidden="true" />
              检查账户活动
            </Button>
          </Panel>
          <div className="ac-guide">
            <h2>
              <Unplug aria-hidden="true" />
              退出范围
            </h2>
            <p>部分应用维护自己的会话。退出 SEER 后，仍需等待这些应用确认。</p>
            <a className="ac-link" href="/account/consents">
              <ArrowRight aria-hidden="true" />
              查看应用授权
            </a>
          </div>
        </aside>
      </div>
      {details && (
        <DeviceDetails
          device={details}
          close={() => setDetails(undefined)}
          retire={() => {
            setDetails(undefined);
            if (details.current) logout();
            else setTarget(details);
          }}
        />
      )}
      {target && (
        <Retire
          target={target}
          profile={profile}
          close={() => setTarget(undefined)}
          refresh={() => {
            setTarget(undefined);
            resource.retry();
          }}
        />
      )}
    </>
  );
}
