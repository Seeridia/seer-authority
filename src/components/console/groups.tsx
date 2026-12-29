"use client";

import {
  AppWindow,
  ArrowRight,
  ChevronRight,
  ChevronsUpDown,
  ContactRound,
  PenLine,
  Plus,
  Search as SearchIcon,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Placeholder } from "@/components/ui/skeleton";
import { api, explain, Loading, Nothing, Notice, useResource } from "@/components/workspace";
import { membershipReview } from "@/lib/membership";
import { Matrix, MatrixSkeleton } from "./application-pages";
import { type Snapshot, TableList, verdict } from "./blocks";
import {
  AvatarName,
  Details,
  fields,
  Heading,
  Hint,
  RowPlaceholders,
  Search,
  Task,
  Tile,
} from "./common";
import { type Command, type Group, groupLabel, type Page, short, type User } from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

function applications(group: Group) {
  return (
    group.clients.map((client) => client.name || short(client.id)).join("、") || "暂无关联应用"
  );
}

function MembershipImpact({
  person,
  review,
}: {
  person: Pick<User, "id" | "name">;
  review: ReturnType<typeof membershipReview>;
}) {
  const { rows, results } = review;
  const failed = results.filter((test) => !test.passed);
  return (
    <div className="grid gap-3">
      {rows
        .filter((row) => row.gained || row.shadowed.length)
        .map(({ app, before, after, gained, shadowed }) => (
          <div key={app.id}>
            <strong className={shadowed.length ? "text-destructive" : undefined}>
              {person.name} · {app.name} · {verdict[before.verdict]} → {verdict[after.verdict]}
            </strong>
            {gained && <p>按当前测试条件，「{after.reason}」将允许访问。</p>}
            {!!shadowed.length && (
              <>
                <Notice danger message={shadowed.join(" ")} />
                <a className="adm-link" href={`/admin/clients/${app.id}?tab=access`}>
                  检查策略顺序
                </a>
              </>
            )}
          </div>
        ))}
      <h2>已保存的回归测试</h2>
      <p>
        {results.length
          ? `${results.length - failed.length} 项通过，${failed.length} 项未通过。`
          : "此用户暂无已保存的测试。"}
      </p>
      {failed.map((test) => (
        <div key={test.id}>
          <a className="adm-link" href={`/admin/tests?case=${test.id}`}>
            {test.name}
          </a>
          <p className="text-destructive">
            {test.failedNow ? "调整后失败" : "调整前也未通过"} · 预期
            {verdict[test.expected]}，实际
            {verdict[test.verdict]} · {test.reason}
          </p>
        </div>
      ))}
      <h2>各应用的访问依据</h2>
      <small>下表假设用户已连接私网并通过本次验证。回归测试按各自保存的条件判断。</small>
      <TableList
        heads={["应用", "当前", "调整后", "依据"]}
        empty="暂无可判断的应用。"
        rows={rows.map(({ app, before, after }) => ({
          id: app.id,
          cells: [
            <a key="app" href={`/admin/tests?app=${app.id}&user=${person.id}`}>
              {app.name}
            </a>,
            verdict[before.verdict],
            verdict[after.verdict],
            after.reason,
          ],
        }))}
      />
    </div>
  );
}

function useMembershipReview() {
  const { confirm } = useAdmin();
  const [blocked, setBlocked] = useState<ReactNode>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function check(user: User, groups: string[], command: Command) {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const data = await api<Snapshot>("admin/policies", {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const person = data.people.find((p) => p.id === user.id);
      if (
        !person ||
        person.version !== user.version ||
        person.groups.length !== user.groups.length ||
        person.groups.some((key) => !user.groups.includes(key))
      ) {
        setBlocked(<Notice danger message="成员信息已变化，请刷新后重新检查。" />);
        return;
      }
      const impact = membershipReview(data.book, data.apps, person, groups, data.tests);
      const review = (
        <>
          {command.review}
          <MembershipImpact person={person} review={impact} />
        </>
      );
      if (impact.conflict) setBlocked(review);
      else confirm({ ...command, review });
    } catch (error) {
      if (!controller.signal.aborted) setBlocked(<Notice danger message={explain(error)} />);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const close = () => setBlocked(undefined);
  const problem = blocked && (
    <Task
      open
      close={close}
      title="分组变更未通过检查"
      description="更改未保存。请根据下方提示核对后再检查。"
    >
      {blocked}
      <DialogFooter>
        <Button onClick={close}>返回编辑</Button>
      </DialogFooter>
    </Task>
  );
  return { check, busy, problem };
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
  const { check, busy, problem } = useMembershipReview();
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
    void check(user, selected, {
      title: "检查分组变更",
      summary:
        "保存后，用户将只属于所选权限组。若不再满足某个应用的访问条件，该应用的授权将被撤回。",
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
      title="调整权限组"
      description="勾选要保留或加入的权限组。全部取消后，用户将退出所有权限组，平台角色不变。"
    >
      <Details
        items={[
          ["用户", user.name],
          ["当前分组", names(user.groups)],
        ]}
      />
      {problem}
      <FieldSet disabled={busy}>
        <FieldLegend className="sr-only">权限组</FieldLegend>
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
        <p role="alert">每位用户最多加入 100 个权限组。请取消勾选多余的组。</p>
      )}
      {unknown && <p role="alert">权限组信息已变化，请刷新后重新核对。</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button disabled={busy || !changed.length || unknown || oversized} onClick={review}>
          {busy ? "检查中…" : "检查变更"}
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
      title: group ? "更改组名称？" : "新建权限组？",
      summary: "组标识创建后不可更改。加入权限组不会获得平台管理权限。",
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
      success: group ? "权限组已更新。" : "权限组已创建。",
      after: () => done(group?.key ?? key),
    });
  }
  return (
    <Task
      open
      close={close}
      title={group ? "重命名权限组" : "新建权限组"}
      description={
        group
          ? `组标识 ${group.key} 保持不变。`
          : "创建后可添加成员。成员能否访问应用取决于应用的访问策略。"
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
  const { revision } = useAdmin();
  const { check, busy, problem } = useMembershipReview();
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<string[]>([]);
  const [editing, setEditing] = useState<User>();
  const [limited, limit] = useState(true);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, warn] = useState("");
  function editTerm(user: User) {
    const current = user.expirations?.[group.key];
    const d = current ? new Date(current.until) : new Date(Date.now() + 7 * 86400000);
    setDate(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
    setNote(current?.note ?? "");
    limit(true);
    warn("");
    setEditing(user);
  }
  function reviewTerm(e: FormEvent) {
    e.preventDefault();
    if (!editing || busy) return;
    const d = new Date(date);
    if (limited && !(d.getTime() > Date.now())) return warn("到期时间必须晚于当前时间。");
    const when = limited ? d.toLocaleString("zh-CN", { timeZoneName: "short" }) : "长期有效";
    void check(
      editing,
      limited ? editing.groups.filter((key) => key !== group.key) : editing.groups,
      {
        title: limited ? "确认设置到期时间？" : "改为长期有效？",
        summary: limited
          ? `${editing.name} 在「${group.name}」的成员资格将于 ${when} 到期。到期后，系统将按用户剩余的权限组重新判断访问资格。`
          : `${editing.name} 在「${group.name}」的成员资格将不再自动到期，原到期时间和备注将清除。`,
        review: (
          <Details
            items={[
              ["成员", editing.name],
              ["权限组", group.name],
              ["有效期", when],
              ...(limited && note.trim() ? [["备注", note.trim()] as [string, string]] : []),
            ]}
          />
        ),
        method: "PATCH",
        path: `groups/${group.key}/members/${editing.id}`,
        version: editing.version,
        body: {
          until: limited ? d.toISOString() : null,
          ...(limited ? { note: note.trim() } : {}),
        },
        success: limited ? "已设置成员有效期。" : "已改为长期有效。",
        after: () => setEditing(undefined),
      },
    );
  }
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
    const groups = add
      ? [...person.groups, group.key]
      : person.groups.filter((key) => key !== group.key);
    void check(person, groups, {
      title: add ? "添加成员？" : `将「${person.name}」移出「${group.name}」？`,
      summary: add
        ? "加入后，用户可访问的应用可能变化。若失去访问资格，系统会撤回对应授权。平台角色不变。"
        : "移出后，用户可访问的应用可能变化。若失去访问资格，系统会撤回对应授权。平台角色不变。",
      review: (
        <Details
          items={[
            ["用户", person.name],
            ["权限组", group.name],
            ["关联应用", applications(group)],
          ]}
        />
      ),
      method: add ? "PUT" : "DELETE",
      path: `groups/${group.key}/members/${person.id}`,
      version: person.version,
      danger: !add,
      success: add ? "已添加成员。" : "已移出权限组。",
      after: () => {
        if (!add && result.data?.items.length === 1) setPages(pages.slice(0, -1));
      },
    });
  }
  const data = result.data;
  return (
    <>
      {problem}
      {editing && (
        <Task
          open
          close={() => setEditing(undefined)}
          title="设置有效期"
          description={editing.name + " / " + group.name}
        >
          <form className="grid gap-5" onSubmit={reviewTerm}>
            <label className="grid gap-2">
              有效期
              <select
                className="h-10 rounded-lg border px-3"
                value={limited ? "date" : "never"}
                onChange={(e) => limit(e.target.value === "date")}
              >
                <option value="date">指定日期和时间</option>
                <option value="never">长期有效</option>
              </select>
            </label>
            {limited && (
              <>
                <label htmlFor="member-until" className="grid gap-2">
                  到期时间（{Intl.DateTimeFormat().resolvedOptions().timeZone}）
                  <Input
                    id="member-until"
                    type="datetime-local"
                    required
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      warn("");
                    }}
                  />
                </label>
                <label htmlFor="member-note" className="grid gap-2">
                  备注（可选）
                  <Input
                    id="member-note"
                    maxLength={128}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </>
            )}
            {error && limited && <Notice message={error} danger />}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(undefined)}>
                取消
              </Button>
              <Button disabled={busy} type="submit">
                查看影响
              </Button>
            </DialogFooter>
          </form>
        </Task>
      )}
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
          placeholder="姓名、用户名或邮箱"
          submit="查找"
          onChange={(e) => {
            if (!e.target.value) {
              setQuery("");
              setPages([]);
            }
          }}
        />
      </form>
      <Loading {...result} skeleton={<RowPlaceholders people />}>
        {data &&
          (!data.items.length ? (
            <Nothing title={query ? "没有匹配的用户" : "暂无成员"} />
          ) : (
            <div className="adm-rows adm-member-rows">
              {data.items.map((user) => {
                const included = add && user.groups.includes(group.key);
                const expiry = user.expirations?.[group.key];
                return (
                  <div className="adm-row" key={user.id}>
                    <a href={`/admin/users/${user.id}`} className="adm-grow">
                      <AvatarName name={user.name} subtitle={user.username ?? short(user.id)} />
                    </a>
                    {!add && (
                      <button
                        type="button"
                        className="adm-link"
                        disabled={busy}
                        aria-label={user.name + " · 设置有效期"}
                        onClick={() => editTerm(user)}
                      >
                        {expiry
                          ? new Date(expiry.until).toLocaleDateString("zh-CN") + " 到期"
                          : "有效期"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="adm-link"
                      data-danger={!add}
                      disabled={included || busy}
                      onClick={() => change(user)}
                    >
                      {included ? (
                        "已加入"
                      ) : add ? (
                        "添加"
                      ) : (
                        <>
                          <span className="adm-wide">移出权限组</span>
                          <span className="adm-narrow">移除</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
      </Loading>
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
        label="搜索权限组"
        placeholder="组名称或组标识"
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
        {!visible.length && <Nothing title="没有匹配的权限组" />}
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
    <Screen page="groups">
      <Heading title="权限组" mobile>
        <Button onClick={create}>
          <Plus data-icon="inline-start" />
          新建权限组
        </Button>
      </Heading>
      <Loading {...result} skeleton={<GroupsSkeleton />}>
        {groups &&
          (!current ? (
            <Nothing title="暂无权限组" hint="新建权限组后可添加成员。" />
          ) : (
            <div className="adm-split adm-group-split">
              <div className="adm-stack adm-wide">
                <section className="adm-card">
                  <div className="adm-between">
                    <h2>全部权限组</h2>
                    <span>{groups.length} 个</span>
                  </div>
                  <GroupList groups={groups} current={current} select={select} />
                </section>
                <Hint title="先检查访问影响" href="/admin/deliveries" label="查看操作与通知">
                  调整成员可能改变用户能访问的应用。保存前请核对各应用的判断结果，保存后可跟踪撤权通知。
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
                    <Button
                      variant="outline"
                      onClick={() => setMode("switch")}
                      className="adm-narrow"
                    >
                      <ChevronsUpDown data-icon="inline-start" />
                      切换权限组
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
                      <span className="adm-label">重命名权限组</span>
                      <ChevronRight />
                    </button>
                  </div>
                </section>
                <Matrix group={current.key} />
                <section className="adm-card adm-members">
                  <div className="adm-between">
                    <h2>组内成员</h2>
                    <button type="button" className="adm-link" onClick={() => setMode("add")}>
                      添加成员
                    </button>
                  </div>
                  <MemberList key={current.key} group={current} mode="preview" choose={setMode} />
                </section>
              </div>
            </div>
          ))}
      </Loading>
      {(mode === "new" || (mode === "rename" && current)) && (
        <GroupEditor group={mode === "new" ? undefined : current} close={close} done={select} />
      )}
      {current && groups && (
        <Task open={mode === "switch"} close={close} title="切换权限组">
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

function GroupsSkeleton() {
  return (
    <div className="adm-split adm-group-split">
      <section className="adm-card adm-wide">
        <h2>全部权限组</h2>
        <Placeholder className="sk-field" />
        <RowPlaceholders />
      </section>
      <div className="adm-stack">
        <section className="adm-card adm-selected-group">
          <div className="adm-between">
            <div className="adm-label">
              <h2>
                <Placeholder />
              </h2>
              <small>
                <Placeholder className="sk-sub" />
              </small>
            </div>
            <Placeholder className="sk-action" />
          </div>
          <div className="adm-rows">
            <div className="adm-row adm-wide">
              <Placeholder className="sk-icon" />
              <span>关联应用</span>
              <span className="adm-grow">
                <Placeholder />
              </span>
              <Placeholder className="sk-tag" />
            </div>
            <div className="adm-row adm-narrow">
              <Placeholder className="adm-tile" />
              <span className="adm-label">
                <strong>关联应用</strong>
                <small>
                  <Placeholder />
                </small>
              </span>
              <Placeholder className="sk-icon" />
            </div>
            <div className="adm-row adm-narrow">
              <Placeholder className="adm-tile" />
              <span className="adm-label">重命名权限组</span>
              <Placeholder className="sk-icon" />
            </div>
          </div>
        </section>
        <MatrixSkeleton />
      </div>
    </div>
  );
}
