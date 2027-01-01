"use client";

import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ContactRound,
  History,
  Laptop,
  LockKeyhole,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
} from "lucide-react";
import { useState } from "react";
import { AccountLink } from "@/components/account-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Placeholder } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loading, Nothing, useResource, when } from "@/components/workspace";
import {
  AvatarName,
  Choice,
  Details,
  fields,
  Hint,
  RowPlaceholders,
  Search,
  Status,
  TablePlaceholder,
  Task,
  Tile,
  tableColumns,
} from "./common";
import styles from "./directory.module.css";
import { AccessSkeleton, ApplicationAccess, EditMembership, membershipTerm } from "./groups";
import {
  clock,
  type Detail,
  type Device,
  day,
  type Group,
  groupLabel,
  short,
  type User,
} from "./model";
import { useAdmin } from "./proof";
import { DirectoryTabs, Screen } from "./screen";
import { useList } from "./use-list";

const statuses: Record<string, string> = { "": "全部状态", active: "已启用", disabled: "已停用" };
const roles: Record<string, string> = {
  "": "平台角色",
  member: "普通用户",
  authority_admin: "管理员",
};
const factors = { "": "全部验证状态", enabled: "已就绪", disabled: "未就绪" };
function lastLogin(user: User) {
  if (!user.lastLoginAt) return "暂无记录";
  const today = new Date().toISOString();
  const date = day(user.lastLoginAt);
  const recent =
    date === day(today)
      ? "今天"
      : date === day(new Date(Date.now() - 86400_000).toISOString())
        ? "昨天"
        : "";
  return recent && Date.now() - Date.parse(user.lastLoginAt) < 2 * 86400_000
    ? `${recent} ${clock(user.lastLoginAt)}`
    : date;
}
function AccountStatus({ user }: { user: User }) {
  return user.status === "disabled" ? (
    <Status>已停用</Status>
  ) : (
    <Status tone="success">已启用</Status>
  );
}
function memberships(user: User, groups?: Group[]) {
  return (
    user.groups
      .map((key) => groupLabel(groups, key) + (user.expirations?.[key] ? "（临时）" : ""))
      .join("、") || "无"
  );
}
export function Directory() {
  const { revision } = useAdmin();
  const list = useList<User>("users", ["role", "group", "status", "mfa", "sessions", "since"], 7);
  const users = list.result;
  const groups = useResource<{ items: Group[] }>("admin/groups", revision);
  const [open, setOpen] = useState(false);
  const date = list.value("since");
  const range = date ? `自 ${day(date)} 起` : "全部时间";
  const sessions = list.value("sessions");
  const sessionLabel =
    sessions === "active" ? "有活跃会话" : sessions === "none" ? "无活跃会话" : "";
  const summary = `${range} · 共 ${users.data?.total ?? "…"} 位用户`;
  const mobileFilters = [
    list.value("status") && statuses[list.value("status")],
    list.value("role") && roles[list.value("role")],
  ]
    .filter(Boolean)
    .join(" · ");
  const filters = () => setOpen(true);
  const filtered = !!(list.current || list.term || list.value("cursor"));
  const clearSearch = () => list.apply({ q: "" });
  return (
    <Screen
      page="users"
      title="用户与群组"
      actions={
        <div className="adm-pair adm-wide">
          <Button variant="outline" onClick={() => list.apply({ mfa: "disabled" })}>
            <ShieldAlert data-icon="inline-start" />
            双重验证未就绪
          </Button>
          <a className={buttonVariants()} href="/admin/groups">
            管理权限组
          </a>
        </div>
      }
    >
      <DirectoryTabs page="users" />
      <section className={`adm-table-box ${styles.catalog}`}>
        <form
          method="post"
          autoComplete="off"
          className="adm-toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            list.apply(fields(e.currentTarget));
          }}
          key={list.term}
        >
          <Search
            label="搜索用户"
            id="q"
            placeholder="姓名、用户名或邮箱"
            submit="查询"
            defaultValue={list.term}
            onChange={(e) => {
              if (list.term && !e.target.value) clearSearch();
            }}
          />
          <div className="adm-pair adm-wide">
            <Choice
              name="status"
              label="账户状态"
              items={statuses}
              value={list.value("status")}
              onChange={(e) => list.apply({ status: e.target.value })}
            />
            <Choice
              name="role"
              label="平台角色"
              items={roles}
              value={list.value("role")}
              onChange={(e) => list.apply({ role: e.target.value })}
            />
          </div>
          <button
            type="button"
            className="adm-link adm-end"
            onClick={filters}
            aria-label="筛选条件"
          >
            <SlidersHorizontal />
            筛选{list.current && `（${new URLSearchParams(list.current).size}）`}
          </button>
          {filtered && (
            <button className="adm-link adm-reset" type="button" onClick={list.reset}>
              重置
            </button>
          )}
        </form>
        <div className={styles.scope}>
          {users.data && <small className="adm-narrow">{summary}</small>}
          {mobileFilters && (
            <button type="button" className="adm-link adm-narrow" onClick={filters}>
              {mobileFilters}
            </button>
          )}
          {date && (
            <button type="button" className="adm-link adm-wide" onClick={filters}>
              {range}
            </button>
          )}
          {sessionLabel && (
            <button type="button" className="adm-link" onClick={filters}>
              {sessionLabel}
            </button>
          )}
          {list.value("mfa") && (
            <button type="button" className="adm-link" onClick={filters}>
              双重验证{list.value("mfa") === "enabled" ? "已就绪" : "未就绪"}
            </button>
          )}
          {list.value("group") && (
            <button type="button" className="adm-link" onClick={filters}>
              {groupLabel(groups.data?.items, list.value("group"))}
            </button>
          )}
        </div>
        <Loading {...users} skeleton={<TablePlaceholder kind="users" />}>
          {users.data &&
            (!users.data.items.length ? (
              <div className={styles.empty} role="status">
                <Nothing title={filtered ? "没有匹配的用户" : "暂无用户"} />
                {filtered && (
                  <Button variant="outline" onClick={list.term ? clearSearch : list.reset}>
                    {list.term ? "清空搜索" : "查看全部用户"}
                  </Button>
                )}
              </div>
            ) : (
              <Table className="adm-table adm-users" aria-label="用户目录">
                <TableHeader>
                  <TableRow>
                    {tableColumns.users.map((label) => (
                      <TableHead key={label}>{label}</TableHead>
                    ))}
                    <TableHead aria-label="详情" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.data.items.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell>
                        <a className="adm-row-link" href={`/admin/users/${user.id}`}>
                          <AvatarName
                            name={user.name}
                            subtitle={
                              sessions
                                ? `${user.activeSessions} 个活跃会话`
                                : user.username
                                  ? `@${user.username}`
                                  : short(user.id)
                            }
                            tone={user.admin ? "warning" : undefined}
                          />
                        </a>
                      </TableCell>
                      <TableCell>{user.admin ? "管理员" : "普通用户"}</TableCell>
                      <TableCell>{memberships(user, groups.data?.items)}</TableCell>
                      <TableCell>
                        <Status tone={user.mfa ? "success" : "warning"}>
                          {user.mfa ? "已就绪" : "未就绪"}
                        </Status>
                      </TableCell>
                      <TableCell>{lastLogin(user)}</TableCell>
                      <TableCell>
                        <AccountStatus user={user} />
                      </TableCell>
                      <TableCell>
                        <ChevronRight />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ))}
        </Loading>
        {!!users.data?.items.length && list.pager(summary)}
      </section>
      <a className={`adm-link ${styles.guide}`} href="/admin/policies?view=default">
        查看注册后的默认访问策略 <ArrowRight aria-hidden />
      </a>
      <Task
        open={open}
        close={() => setOpen(false)}
        title="筛选用户"
        description="可同时筛选账户状态、平台角色、权限组、双重验证、会话和最近登录时间。"
      >
        <form
          className="adm-form"
          method="post"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const values = fields(e.currentTarget);
            const days = Number(values.period);
            list.apply({
              ...values,
              since: days
                ? new Date(Date.now() - days * 86400_000).toISOString()
                : values.period === "keep"
                  ? date
                  : "",
            });
            setOpen(false);
          }}
        >
          <FieldGroup>
            <Search label="搜索用户" placeholder="姓名、用户名或邮箱" defaultValue={list.term} />
            <Field>
              <FieldLabel htmlFor="status">账户状态</FieldLabel>
              <Choice
                id="status"
                name="status"
                label="账户状态"
                items={statuses}
                defaultValue={list.value("status")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="role">平台角色</FieldLabel>
              <Choice
                id="role"
                name="role"
                label="平台角色"
                items={roles}
                defaultValue={list.value("role")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="mfa">双重验证</FieldLabel>
              <Choice
                name="mfa"
                id="mfa"
                label="双重验证"
                items={factors}
                defaultValue={list.value("mfa")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="group">权限组</FieldLabel>
              <Loading {...groups} skeleton={<Placeholder className="sk-field" />}>
                {groups.data && (
                  <Choice
                    id="group"
                    name="group"
                    label="权限组"
                    items={{
                      "": "全部权限组",
                      ...Object.fromEntries(groups.data.items.map((g) => [g.key, g.name])),
                    }}
                    defaultValue={list.value("group")}
                  />
                )}
              </Loading>
            </Field>
            <Field>
              <FieldLabel htmlFor="sessions">会话</FieldLabel>
              <Choice
                id="sessions"
                name="sessions"
                label="会话"
                items={{ "": "全部会话状态", active: "有活跃会话", none: "无活跃会话" }}
                defaultValue={sessions}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="period">最近登录</FieldLabel>
              <Choice
                id="period"
                name="period"
                label="最近登录"
                items={{
                  "": "全部时间",
                  "7": "最近 7 天",
                  "30": "最近 30 天",
                  ...(date ? { keep: range } : {}),
                }}
                defaultValue={date ? "keep" : ""}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                list.reset();
                setOpen(false);
              }}
            >
              重置
            </Button>
            <Button type="submit">应用筛选</Button>
          </DialogFooter>
        </form>
      </Task>
    </Screen>
  );
}

export function AccountDetails({ id }: { id: string }) {
  return (
    <Screen
      page="users"
      title="用户详情"
      actions={
        <div className="adm-pair adm-wide">
          <a
            className={buttonVariants({ variant: "outline" })}
            href={`/admin/audit?target=${encodeURIComponent(id)}&from=user`}
          >
            <History data-icon="inline-start" />
            查看相关日志
          </a>
          <a
            className={buttonVariants({ variant: "outline" })}
            href={`/admin/tests?user=${encodeURIComponent(id)}`}
          >
            <Shield data-icon="inline-start" />
            测试访问
          </a>
        </div>
      }
    >
      <div className={`adm-between adm-narrow ${styles.navigation}`}>
        <a className="adm-link" href="/admin/users">
          <ArrowLeft />
          全部用户
        </a>
        <a className="adm-link" href={`/admin/tests?user=${encodeURIComponent(id)}`}>
          <Shield />
          测试访问
        </a>
        <a className="adm-link" href={`/admin/audit?target=${encodeURIComponent(id)}&from=user`}>
          <History />
          查看相关日志
        </a>
      </div>

      <Person id={id} />
    </Screen>
  );
}

export function Person({ id }: { id: string }) {
  const { revision, admin, confirm } = useAdmin();
  const path = `users/${id}`;
  const user = useResource<Detail>(`admin/${path}`, revision);
  const groups = useResource<{ items: Group[] }>("admin/groups", revision);
  const [edit, setEdit] = useState(false);
  const pendingLayout = <PersonSkeleton />;
  if (!user.data) return <Loading {...user} skeleton={pendingLayout} />;
  const detail = user.data;
  const { version, name } = detail;
  const disabled = detail.status === "disabled";
  const methods = [
    detail.hasPassword && "密码",
    ...detail.connections,
    detail.passkeys > 0 && `通行密钥（${detail.passkeys}）`,
  ].filter(Boolean);
  const address = detail.email?.replace(/^(.).*(?=@)/u, "$1•••");
  function status() {
    confirm({
      title: disabled ? "启用账户？" : "停用账户？",
      summary: disabled
        ? `${name} 可重新登录。原有会话和应用授权不会恢复。`
        : `${name} 将立即退出所有设备上的 SEER，应用授权将被撤回，个人访问令牌将失效。应用下次检查时会拒绝访问。`,
      path,
      version,
      method: "PATCH",
      body: {
        status: disabled ? "active" : "disabled",
        reasonCode: disabled ? "restored" : "access_removed",
      },
      danger: !disabled,
      success: disabled ? "账户已启用。" : "账户已停用。",
    });
  }
  function role() {
    confirm({
      title: detail.admin ? "移除管理员角色？" : "授予管理员角色？",
      summary: detail.admin
        ? `${name} 将退出管理控制台，个人访问令牌将失效。账户和权限组保留。`
        : `请确认账户归属。${name} 将能管理全平台的用户、应用和访问策略，包括授予其他用户管理员角色。`,
      path: `${path}/role`,
      version,
      method: "PATCH",
      body: { role: "authority_admin", granted: !detail.admin },
      danger: true,
      success: "管理角色已更新。",
    });
  }
  return (
    <Loading {...user} skeleton={pendingLayout}>
      <section className="adm-card adm-summary">
        <AvatarName
          name={name}
          large
          title={
            <>
              {name}
              <AccountStatus user={detail} />
            </>
          }
          subtitle={detail.username || short(detail.id)}
        />
        <div className="adm-label">
          <small>联系邮箱</small>
          <strong>
            {address ?? "未绑定"}
            {address && !detail.emailVerified && " · 未确认"}
          </strong>
        </div>
        <div className="adm-label">
          <small>最近登录</small>
          <strong>{lastLogin(detail)}</strong>
        </div>
        <Button variant="outline" onClick={status}>
          {disabled ? "启用账户" : "停用账户"}
        </Button>
      </section>
      <ApplicationAccess user={detail} />
      <div className="adm-split adm-person-split">
        <div className="adm-stack">
          <section className="adm-card">
            <h2>角色与访问</h2>
            <div className="adm-rows">
              <div className="adm-row">
                <Shield />
                <div className="adm-label">
                  <strong>{detail.admin ? "管理员" : "成员"}</strong>
                  <small>平台角色决定能否使用管理控制台。</small>
                </div>
                <Button variant="outline" onClick={role}>
                  {detail.admin ? "移除管理员角色" : "授予管理员角色"}
                </Button>
              </div>
              <div className="adm-row">
                <ContactRound />
                <div className="adm-label">
                  <strong>权限组</strong>
                  {detail.groups.map((key) => (
                    <div key={key}>
                      <a
                        className="adm-link"
                        href={`/admin/groups?group=${encodeURIComponent(key)}`}
                      >
                        {groupLabel(groups.data?.items, key)}
                      </a>
                      <small
                        className={styles.termLabel}
                        data-temporary={!!detail.expirations?.[key]}
                      >
                        {membershipTerm(detail, key)}
                      </small>
                    </div>
                  ))}
                  {!detail.groups.length && <small>暂未加入权限组</small>}
                  <small>加入权限组不会获得平台管理权限。</small>
                </div>
                <Button
                  variant="outline"
                  disabled={!groups.data || groups.refreshing || user.refreshing}
                  onClick={() => setEdit(true)}
                >
                  调整分组
                </Button>
              </div>
              {groups.error && <Loading {...groups} />}
            </div>
          </section>
          <section className="adm-card">
            <h2>登录保护</h2>
            <Details
              items={[
                ["双重验证", detail.mfa ? "已就绪" : "未就绪"],
                ["登录方式", methods.join("、") || "暂无可用方式"],
              ]}
            />
            <p className="adm-note">
              <LockKeyhole />
              这里只显示登录方式和验证状态，管理员无法查看密码或恢复码。
            </p>
            <details>
              <summary className="adm-link">账户标识</summary>
              <Details
                items={[
                  ["账户 ID", id],
                  ["创建时间", when(detail.createdAt)],
                ]}
              />
            </details>
          </section>
        </div>
        <div className="adm-stack">
          <Devices user={detail} self={admin.userId === id} />
          <Hint title="确认变更" href="/admin/deliveries" label="查看操作记录">
            先核对账户和影响范围。确认后，如需验证身份，系统会提示你继续。
          </Hint>
        </div>
      </div>
      {edit && groups.data && (
        <EditMembership
          key={version}
          groups={groups.data.items}
          user={detail}
          close={() => setEdit(false)}
        />
      )}
    </Loading>
  );
}
function Devices({ user, self }: { user: Detail; self: boolean }) {
  const { revision, confirm } = useAdmin();
  const path = `users/${user.id}/sessions`;
  const devices = useResource<{ items: Device[]; version: number }>(`admin/${path}`, revision);
  const [selected, select] = useState<string>();
  const device = devices.data?.items.find((item) => item.id === selected);
  function revoke(target?: Device) {
    if (!devices.data || self) return;
    confirm({
      title: target ? "撤销这台设备的会话？" : "退出全部在线设备？",
      summary: target
        ? `${user.name} 将在 ${target.label} 上退出 SEER，并结束该会话关联的应用访问。其他设备和资料授权不受影响。应用内可能仍保持登录。`
        : `${user.name} 将在所有设备上退出 SEER，应用授权将被撤回，个人访问令牌将失效。应用内可能仍保持登录，可在「操作与通知」查看撤权通知进度。`,
      path: target ? `${path}/${target.id}` : path,
      method: "DELETE",
      version: devices.data.version,
      danger: true,
      success: target ? "设备会话已撤销。" : "全部设备会话已撤销。",
      after: () => select(undefined),
    });
  }
  return (
    <section className="adm-card">
      <div className="adm-between">
        <h2>在线设备</h2>
        {self ? (
          <AccountLink className="adm-link" href="/account/sessions">
            管理自己的设备
          </AccountLink>
        ) : (
          !!devices.data?.items.length && (
            <button type="button" className="adm-link" onClick={() => revoke()}>
              退出全部设备
            </button>
          )
        )}
      </div>
      <Loading {...devices} skeleton={<RowPlaceholders count={2} />}>
        {devices.data &&
          (devices.data.items.length === 0 ? (
            <p className="adm-note">该账户没有已登录的设备</p>
          ) : (
            <div className="adm-rows">
              {devices.data.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="adm-row adm-device"
                  onClick={() => select(item.id)}
                >
                  <Tile icon={/iOS|Android/.test(item.label) ? Smartphone : Laptop} />
                  <span className="adm-label">
                    <strong>
                      {item.label}
                      {item.current && " · 当前设备"}
                    </strong>
                    <small>{when(item.createdAt)} 登录</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          ))}
      </Loading>
      <Task
        open={!!device}
        close={() => select(undefined)}
        title="设备会话"
        description="设备名称由浏览器提供。请核对登录时间，以免撤销其他会话。"
      >
        {device && (
          <>
            <Details
              items={[
                ["账户", user.name],
                ["设备", device.label],
                ["登录时间", when(device.createdAt)],
                ["到期时间", when(device.expiresAt)],
              ]}
            />
            {!self && (
              <Button variant="destructive" onClick={() => revoke(device)}>
                撤销会话
              </Button>
            )}
          </>
        )}
      </Task>
    </section>
  );
}

function PersonSkeleton() {
  return (
    <>
      <section className="adm-card adm-summary">
        <span className="adm-person">
          <Placeholder className="sk-face" />
          <span className="adm-label">
            <strong>
              <Placeholder />
            </strong>
            <small>
              <Placeholder className="sk-sub" />
            </small>
          </span>
        </span>
        <span className="adm-label">
          <small>联系邮箱</small>
          <Placeholder />
        </span>
        <span className="adm-label">
          <small>最近登录</small>
          <Placeholder />
        </span>
        <Placeholder className="sk-action" />
      </section>
      <AccessSkeleton />
      <div className="adm-split adm-person-split">
        <section className="adm-card">
          <h2>角色与访问</h2>
          <RowPlaceholders count={2} />
        </section>
        <section className="adm-card">
          <h2>在线设备</h2>
          <RowPlaceholders count={2} />
        </section>
      </div>
    </>
  );
}
