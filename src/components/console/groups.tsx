"use client";

import {
  AppWindow,
  ArrowRight,
  ChevronRight,
  ChevronsUpDown,
  ContactRound,
  Info,
  PenLine,
  Plus,
  Search as SearchIcon,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading, Nothing, useResource } from "@/components/workspace";
import { AvatarName, Details, fields, Heading, Hint, Search, Task, Tile } from "./common";
import { type Group, groupLabel, type Page, short, type User } from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

function applications(group: Group) {
  return (
    group.clients.map((client) => client.name || short(client.id)).join("、") || "暂无关联应用"
  );
}

export function EditMembership({
  user,
  groups,
  close,
}: {
  user: User;
  groups: Group[];
  close: () => void;
}) {
  const { confirm } = useAdmin();
  const [selected, select] = useState(user.groups);
  const changed = groups.filter(
    (group) => selected.includes(group.key) !== user.groups.includes(group.key),
  );
  const names = (keys: string[]) => keys.map((key) => groupLabel(groups, key)).join("、") || "无";
  const oversized = selected.length > 100;
  const unknown = user.groups.some((key) => !groups.some((group) => group.key === key));
  function review() {
    const affected = changed.flatMap((group) =>
      group.clients.map((client) => client.name || client.id),
    );
    confirm({
      title: "检查分组变更",
      summary: "请核对变更前后的用户组。保存后，相关应用会重新检查这名用户的访问资格。",
      review: (
        <Details
          items={[
            ["用户", user.name],
            ["原分组", names(user.groups)],
            ["调整为", names(selected)],
            ["关联应用", affected.join("、") || "无"],
          ]}
        />
      ),
      method: "PUT",
      path: `users/${user.id}/groups`,
      version: user.version,
      body: { groups: selected },
      success: "已保存分组。",
      after: close,
      accept: "保存分组",
      back: "返回",
    });
  }
  return (
    <Task
      open
      close={close}
      title="调整用户组"
      description="选择要加入的用户组，可多选。取消全部勾选会移除现有组归属，平台角色保持不变。"
    >
      <Details
        items={[
          ["用户", user.name],
          ["当前分组", names(user.groups)],
        ]}
      />
      <FieldSet>
        <FieldLegend className="sr-only">用户组</FieldLegend>
        {groups.map((group) => (
          <Field key={group.key} orientation="horizontal">
            <FieldLabel htmlFor={`check-${group.key}`} className="adm-row">
              <Tile icon={ContactRound} />
              <span className="adm-label">
                <strong>{group.name}</strong>
                <small>{applications(group)}</small>
              </span>
            </FieldLabel>
            <Checkbox
              id={`check-${group.key}`}
              disabled={selected.length >= 100 && !selected.includes(group.key)}
              checked={selected.includes(group.key)}
              onCheckedChange={(checked) =>
                select(checked ? [...selected, group.key] : selected.filter((k) => k !== group.key))
              }
            />
          </Field>
        ))}
      </FieldSet>
      {selected.length >= 100 && (
        <p role="alert">一名用户最多可选择 100 个组。请先移除其他用户组。</p>
      )}
      {unknown && <p role="alert">用户组信息已变化，请刷新后重新核对。</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button disabled={!changed.length || unknown || oversized} onClick={review}>
          检查变更
        </Button>
      </DialogFooter>
    </Task>
  );
}

function GroupEditor({
  group,
  close,
  done,
}: {
  group?: Group;
  close: () => void;
  done: (key: string) => void;
}) {
  const { confirm } = useAdmin();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { name = "", key = "" } = fields(event.currentTarget);
    confirm({
      title: group ? "更改组名称？" : "新建用户组？",
      summary: "组标识固定，用户组不会赋予平台管理权限。",
      review: (
        <Details
          items={[
            ["组名称", name.trim()],
            ["组标识", group?.key ?? key],
          ]}
        />
      ),
      method: group ? "PATCH" : "POST",
      path: group ? `groups/${group.key}` : "groups",
      version: group?.version,
      body: group ? { name } : { name, key },
      success: group ? "用户组已更新。" : "用户组已创建。",
      after: () => done(group?.key ?? key),
    });
  }
  return (
    <Task
      open
      close={close}
      title={group ? "重命名用户组" : "新建用户组"}
      description={
        group ? `组标识 ${group.key} 保持不变。` : "创建后可添加成员。应用准入由服务端目录配置。"
      }
    >
      <form onSubmit={submit} className="adm-form" key={group?.version}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="group-name">组名称</FieldLabel>
            <Input name="name" id="group-name" maxLength={64} required defaultValue={group?.name} />
          </Field>
          {!group && (
            <Field>
              <FieldLabel htmlFor="group-key">组标识</FieldLabel>
              <Input
                id="group-key"
                name="key"
                pattern="[a-z][a-z0-9\-]{1,62}"
                required
                placeholder="如 editors"
              />
            </Field>
          )}
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            取消
          </Button>
          <Button type="submit">下一步</Button>
        </DialogFooter>
      </form>
    </Task>
  );
}

function MemberList({
  group,
  mode,
  choose,
}: {
  group: Group;
  mode: "preview" | "all" | "add";
  choose: (mode: "all" | "add") => void;
}) {
  const { revision, confirm } = useAdmin();
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<string[]>([]);
  const add = mode === "add";
  const preview = mode === "preview";
  const result = useResource<Page<User>>(
    "admin/users/search",
    revision,
    JSON.stringify({
      group: add ? undefined : group.key,
      q: query || undefined,
      limit: preview ? 5 : 25,
      cursor: pages.at(-1),
    }),
  );
  function change(person: User) {
    confirm({
      title: add ? "添加成员？" : "移出用户组？",
      summary: add
        ? "用户加入后，相关应用会按准入规则判断访问资格。"
        : "移出后，相关应用将重新核对访问资格。平台角色保持不变。",
      review: (
        <Details
          items={[
            ["用户", person.name],
            ["用户组", group.name],
            ["关联应用", applications(group)],
          ]}
        />
      ),
      method: add ? "PUT" : "DELETE",
      path: `groups/${group.key}/members/${person.id}`,
      version: person.version,
      danger: !add,
      success: add ? "已添加成员。" : "已移出用户组。",
      after: () => {
        if (!add && result.data?.items.length === 1) setPages(pages.slice(0, -1));
      },
    });
  }
  const data = result.data;
  return (
    <>
      <form
        method="post"
        className={preview ? "adm-wide" : undefined}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(fields(e.currentTarget).q?.trim() ?? "");
          setPages([]);
        }}
      >
        <Search
          label={add ? "查找用户" : "查找组内成员"}
          placeholder="按姓名或用户名查找"
          submit="查找"
          onChange={(e) => {
            if (!e.target.value) {
              setQuery("");
              setPages([]);
            }
          }}
        />
      </form>
      {!data ? (
        <Loading {...result} />
      ) : !data.items.length ? (
        <Nothing title={query ? "没有匹配的用户" : "暂无成员"} />
      ) : (
        <div className="adm-rows adm-member-rows">
          {data.items.map((user) => {
            const included = add && user.groups.includes(group.key);
            return (
              <div className="adm-row" key={user.id}>
                <a href={`/admin/users/${user.id}`} className="adm-grow">
                  <AvatarName name={user.name} subtitle={user.username ?? short(user.id)} />
                </a>
                <button
                  type="button"
                  className="adm-link"
                  data-danger={!add}
                  disabled={included}
                  onClick={() => change(user)}
                >
                  {included ? (
                    "已加入"
                  ) : add ? (
                    "添加"
                  ) : (
                    <>
                      <span className="adm-wide">移出用户组</span>
                      <span className="adm-narrow">移除</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {preview ? (
        <div className="adm-between adm-member-more">
          <button className="adm-link adm-narrow" type="button" onClick={() => choose("all")}>
            <SearchIcon />
            查找成员
          </button>
          <button className="adm-link" type="button" onClick={() => choose("all")}>
            <ArrowRight />
            <span className="adm-wide">查看完整名单</span>
            <span className="adm-narrow">完整名单</span>
          </button>
        </div>
      ) : (
        <>
          {(!!pages.length || data?.nextCursor) && (
            <div className="adm-between">
              <Button
                variant="outline"
                disabled={!pages.length}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                上一页
              </Button>
              <span>第 {pages.length + 1} 页</span>
              <Button
                variant="outline"
                disabled={!data?.nextCursor}
                onClick={() => {
                  if (data?.nextCursor) setPages([...pages, data.nextCursor]);
                }}
              >
                下一页
              </Button>
            </div>
          )}
          {!add && (
            <button className="adm-link" type="button" onClick={() => choose("add")}>
              <Plus />
              添加成员
            </button>
          )}
        </>
      )}
    </>
  );
}

function GroupList({
  groups,
  current,
  select,
}: {
  groups: Group[];
  current?: Group;
  select: (key: string) => void;
}) {
  const [query, filter] = useState("");
  const visible = groups.filter((g) =>
    `${g.name} ${g.key}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <Search
        label="搜索用户组"
        placeholder="搜索用户组"
        value={query}
        onChange={(e) => filter(e.target.value)}
      />
      <div className="adm-group-list">
        {visible.map((g) => {
          return (
            <button
              type="button"
              className="adm-row"
              key={g.key}
              aria-pressed={current?.key === g.key}
              onClick={() => select(g.key)}
              title={g.key}
            >
              <Tile
                icon={g.clients.length ? AppWindow : ContactRound}
                tone={g.clients.length ? "info" : "muted"}
              />
              <span className="adm-label">
                <strong>{g.name}</strong>
                <small>{g.members} 位成员</small>
              </span>
              <ChevronRight />
            </button>
          );
        })}
        {!visible.length && <Nothing title="没有匹配的用户组" />}
      </div>
    </>
  );
}

export function Groups() {
  const { revision } = useAdmin();
  const params = useSearchParams();
  const result = useResource<{ items: Group[] }>("admin/groups", revision);
  const [mode, setMode] = useState<"new" | "rename" | "all" | "add" | "switch">();
  const groups = result.data?.items;
  const current = groups?.find((group) => group.key === params.get("group")) ?? groups?.[0];
  const close = () => setMode(undefined);
  function select(key: string) {
    window.history.replaceState(null, "", `/admin/groups?group=${encodeURIComponent(key)}`);
    close();
  }
  const create = () => setMode("new");
  const rename = () => setMode("rename");
  const showMembers = mode === "all" || mode === "add";
  const clientId = current?.clients[0]?.id;
  const link =
    clientId && current?.clients.length === 1 ? `/admin/clients/${clientId}` : "/admin/clients";
  return (
    <Screen
      page="groups"
      tools={
        <>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMode("switch")}
            disabled={!current}
            aria-label="查找用户组"
          >
            <SearchIcon />
          </Button>
          <Button variant="ghost" size="icon" onClick={create} aria-label="新建用户组">
            <Plus />
          </Button>
        </>
      }
    >
      <Heading
        title="用户组"
        description="用用户组控制应用准入。组内成员不会因此获得平台管理员权限。"
      >
        <Button onClick={create}>
          <Plus data-icon="inline-start" />
          新建用户组
        </Button>
      </Heading>
      {!groups ? (
        <Loading {...result} />
      ) : !current ? (
        <Nothing title="暂无用户组" hint="新建用户组后可添加成员。" />
      ) : (
        <div className="adm-split adm-group-split">
          <div className="adm-stack adm-wide">
            <section className="adm-card">
              <div className="adm-between">
                <h2>全部用户组</h2>
                <span>{groups.length} 个</span>
              </div>
              <GroupList groups={groups} current={current} select={select} />
            </section>
            <Hint title="先检查访问影响" href="/admin/deliveries" label="查看操作与通知">
              成员调整完成后，应用会按新的准入规则判断访问。可在操作与通知里跟踪撤权进度。
            </Hint>
          </div>
          <div className="adm-stack">
            <section className="adm-card adm-selected-group">
              <div className="adm-between">
                <div className="adm-label">
                  <h2 title={current.key}>{current.name}</h2>
                  <small>{current.members} 位成员</small>
                </div>
                <Button variant="outline" onClick={rename} className="adm-wide">
                  <PenLine data-icon="inline-start" />
                  重命名
                </Button>
                <Button variant="outline" onClick={() => setMode("switch")} className="adm-narrow">
                  <ChevronsUpDown data-icon="inline-start" />
                  切换用户组
                </Button>
              </div>
              <div className="adm-rows">
                <div className="adm-wide adm-row">
                  <AppWindow />
                  <span>关联应用</span>
                  <strong className="adm-grow">{applications(current)}</strong>
                  <a className="adm-link" href={link}>
                    <ArrowRight />
                    应用管理
                  </a>
                </div>
                <a className="adm-row adm-narrow" href={link}>
                  <Tile icon={AppWindow} tone="info" />
                  <span className="adm-label">
                    <strong>关联应用</strong>
                    <small>{applications(current)}</small>
                  </span>
                  <ChevronRight />
                </a>
                <button type="button" className="adm-row adm-narrow" onClick={rename}>
                  <Tile icon={PenLine} />
                  <span className="adm-label">重命名用户组</span>
                  <ChevronRight />
                </button>
              </div>
            </section>
            <section className="adm-card adm-members">
              <div className="adm-between">
                <h2>组内成员</h2>
                <button type="button" className="adm-link" onClick={() => setMode("add")}>
                  添加成员
                </button>
              </div>
              <MemberList key={current.key} group={current} mode="preview" choose={setMode} />
            </section>
            <p className="adm-note adm-narrow">
              <Info />
              用户组只控制业务应用的访问资格。
            </p>
          </div>
        </div>
      )}
      {(mode === "new" || (mode === "rename" && current)) && (
        <GroupEditor group={mode === "new" ? undefined : current} close={close} done={select} />
      )}
      {current && groups && (
        <Task open={mode === "switch"} close={close} title="切换用户组">
          <GroupList groups={groups} current={current} select={select} />
        </Task>
      )}
      {current && showMembers && (
        <Task open close={close} title={mode === "add" ? "添加成员" : "全部组成员"}>
          <Details items={[["所选组", `${current.name} · ${current.members} 位成员`]]} />
          <MemberList key={mode} group={current} mode={mode} choose={setMode} />
          <DialogFooter>
            <Button onClick={close}>关闭</Button>
          </DialogFooter>
        </Task>
      )}
    </Screen>
  );
}
