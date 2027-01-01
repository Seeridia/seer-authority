"use client";

import { AccountLink } from "@/components/account-link";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, when } from "@/components/workspace";
import { CopyValue, Panel, type Snapshot, useSnapshot } from "./blocks";
import { Details, FieldPlaceholders } from "./common";
import { LoginConnections } from "./connections";
import { DefaultMethod } from "./default-method";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

function PlatformPanels({ data }: { data?: Snapshot }) {
  return (
    <>
      <Panel title="注册与登录">
        {data ? (
          <Details items={[["邮箱验证码", data.email ? "已启用" : "未配置"]]} />
        ) : (
          <FieldPlaceholders labels={["邮箱验证码"]} />
        )}
        <a href="/admin/policies?view=default">管理默认访问</a>
        <a href="/admin/users">平台管理员</a>
      </Panel>
      <Panel title="应用接入">
        {data ? (
          <CopyValue value={data.issuer} />
        ) : (
          <div className="sa-code">
            <Placeholder />
            <Placeholder className="sk-face" />
          </div>
        )}
        <a href="/admin/setup?new=1">添加应用</a>
        <a href="/admin/policies?view=default">默认访问</a>
        <a href="/admin/deliveries">操作与通知</a>
      </Panel>
    </>
  );
}

export function SettingsPage() {
  const { admin, logout } = useAdmin();
  const resource = useSnapshot();
  const { data } = resource;
  return (
    <Screen page="settings" title="设置">
      <div className="sa-split">
        <div className="sa-stack">
          <Loading {...resource} skeleton={<PlatformPanels />}>
            {data && <PlatformPanels data={data} />}
          </Loading>
        </div>
        <div className="sa-stack">
          <Panel title="管理登录">
            <p>请保留至少一名可以恢复账户的管理员。</p>
            <Details
              items={[
                ["当前账户", admin.name],
                ["网络", "已连接私网"],
                ["会话到期", when(admin.expiresAt)],
              ]}
            />
            <AccountLink href="/account/security">管理登录方式</AccountLink>
            <Button variant="outline" onClick={logout}>
              退出管理端
            </Button>
          </Panel>
          <DefaultMethod />
          <LoginConnections />
        </div>
      </div>
    </Screen>
  );
}
