"use client";

import { useResource } from "@/components/workspace";
import { ConnectionIcon, Icon, More, Panel, Row, shortTime } from "./common";
import type { Device, Profile } from "./sections";

export function SecurityCheck({ profile, remaining }: { profile: Profile; remaining?: number }) {
  const sessions = useResource<{ items: Device[] }>("me/sessions");
  const recent = sessions.data?.items
    .filter((d) => !d.current && Date.parse(d.createdAt) > Date.now() - 86400_000)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  return (
    <>
      <a className="ac-link" href="/account/security">
        登录与安全
      </a>
      <h1>安全检查</h1>
      <div className="ac-stack">
        <Panel title={recent ? "最近登录的设备" : "登录设备"}>
          <Row
            icon={<Icon name="monitor" />}
            href="/account/sessions"
            title={recent ? recent.label : "查看设备"}
            detail={
              recent
                ? shortTime(recent.createdAt) + " 登录"
                : sessions.data
                  ? `${sessions.data.items.length} 台设备已登录`
                  : undefined
            }
            trailing={recent ? "查看设备" : undefined}
          />
        </Panel>
        <div className="ac-columns">
          <div className="ac-stack">
            <Panel title="登录方式">
              <div className="ac-rows">
                {profile.connections.map(({ id, bound, enabled, label }) => (
                  <Row
                    key={id}
                    title={<bdi>{label}</bdi>}
                    href={bound || enabled ? `/account/security?edit=connection-${id}` : undefined}
                    icon={<ConnectionIcon id={id} />}
                    detail={!enabled ? "登录暂不可用" : undefined}
                    trailing={bound ? "已关联" : enabled ? "关联" : undefined}
                  />
                ))}
                {(profile.mail || profile.changing) && (
                  <Row
                    title={profile.confirmed ? "邮箱" : "添加邮箱"}
                    href="/account/security?edit=email"
                    icon={<Icon name="mail" />}
                    detail={
                      profile.changing
                        ? "等待确认新邮箱"
                        : profile.confirmed
                          ? profile.email
                          : "验证邮箱后，可用验证码登录。"
                    }
                    trailing={profile.confirmed ? "管理" : "添加"}
                  />
                )}
                <Row
                  title={profile.passkeys ? "通行密钥" : "添加通行密钥"}
                  href="/account/security?edit=passkey"
                  icon={<Icon name="fingerprint" />}
                  detail={
                    profile.passkeys
                      ? `已添加 ${profile.passkeys} 个`
                      : "用面容、指纹或设备密码登录。"
                  }
                  trailing="添加"
                />
              </div>
            </Panel>
            <Panel title="双重验证">
              <Row
                icon={<Icon name="shield" />}
                title={profile.mfa ? "已开启" : "未开启"}
                href="/account/security?edit=factor"
                trailing={profile.mfa ? "管理" : "设置"}
              />
            </Panel>
          </div>
          <aside className="ac-stack">
            {profile.mfa && (
              <Panel title="恢复码">
                <strong>
                  {remaining === undefined ? "暂时无法获取剩余数量" : `还剩 ${remaining} 个`}
                </strong>
                <p>
                  无法使用验证器时，可用恢复码重新绑定。每个恢复码只能用一次。生成新的一组后，旧码全部失效。
                </p>
                <More href="/account/security?edit=codes">生成新的恢复码</More>
              </Panel>
            )}
            <More href="/account/activity">查看账户活动</More>
          </aside>
        </div>
      </div>
    </>
  );
}
