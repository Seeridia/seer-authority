"use client";

import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronsUpDown,
  ContactRound,
  PenLine,
  Plus,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Placeholder } from "@/components/ui/skeleton";
import {
  ApiIssue,
  api,
  explain,
  Loading,
  Nothing,
  Notice,
  ResourceAccessLost,
  useResource,
} from "@/components/workspace";
import { membershipReview } from "@/lib/membership";
import { type Snapshot, useSnapshot, verdict } from "./blocks";
import {
  AvatarName,
  Choice,
  Details,
  fields,
  RowPlaceholders,
  Search,
  Status,
  Task,
  Tile,
} from "./common";
import styles from "./directory.module.css";
import {
  accessEstimate,
  accessLog,
  currentMember,
  groupForLink,
  membershipImpact,
} from "./directory-model";
import {
  type Command,
  distinctLabel,
  type Group,
  groupLabel,
  type Page,
  short,
  type User,
} from "./model";
import { useAdmin } from "./proof";
import { DirectoryTabs, Screen } from "./screen";

function applications(group: Group) {
  return (
    group.clients.map((client) => client.name || short(client.id)).join("、") || "暂无关联应用"
  );
}

function localExpiry(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
}

export function membershipTerm(user: User, key: string) {
  if (user.expirations === undefined) return "有效期未知";
  const expiry = user.expirations?.[key];
  return expiry ? `临时成员 · ${localExpiry(expiry.until)} 到期` : "长期有效";
}

const accessTones = {
  allow: "success",
  deny: "destructive",
  verify: "warning",
  unknown: "muted",
} as const;

export function AccessSkeleton({ group = false }: { group?: boolean }) {
  return (
    <section className="adm-card">
      <h2>{group ? "成员与应用" : "各应用的访问依据"}</h2>
      <Placeholder className="sk-sub" />
      <RowPlaceholders status />
    </section>
  );
}

export function ApplicationAccess({
  user,
  group,
}: { user: User; group?: never } | { group: Group; user?: never }) {
  const { refresh } = useAdmin();
  const result = useSnapshot();
  const data = result.data;
  const section = useRef<HTMLElement>(null);
  const ready = !!data;
  useEffect(() => {
    if (!ready || !section.current || !location.hash.startsWith("#application-access")) return;
    const entry = document.getElementById(location.hash.slice(1));
    const target = entry && section.current.contains(entry) ? entry : section.current;
    const group = target.closest("details");
    if (group) group.open = true;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }, [ready]);
  const member = data && user && currentMember(data.people, user);
  const people = group
    ? (data?.people.filter((person) => person.groups.includes(group.key)) ?? [])
    : member
      ? [member]
      : [];
  const stale = group ? people.length !== group.members : !member;
  return (
    <Loading {...result} skeleton={<AccessSkeleton group={!!group} />}>
      {data && (
        <section
          ref={section}
          id="application-access"
          tabIndex={-1}
          className={`adm-card ${styles.access}`}
        >
          <div className="adm-between">
            <h2>{group ? "成员与应用" : "各应用的访问依据"}</h2>
            {user && (
              <a className="adm-link" href={accessLog(user.id)}>
                查看访问记录
              </a>
            )}
          </div>
          {stale ? (
            <>
              <p role="status">成员信息已变化，暂时无法判断。请刷新后核对。</p>
              <Button variant="outline" disabled={result.refreshing} onClick={refresh}>
                刷新成员信息
              </Button>
            </>
          ) : !people.length || !data.apps.length ? (
            <p className="adm-note">
              {!people.length ? "添加成员后可查看各应用的预计结果。" : "暂无可供判断的应用。"}
            </p>
          ) : (
            <>
              <p className="adm-note">
                按已发布策略预计，未指定网络和本次验证状态。
                {group ? "展开应用可查看每位成员的依据。" : "实际登录请查看访问记录。"}
              </p>
              <div className={styles.estimates}>
                {data.apps.map((app) => {
                  const name = distinctLabel(app, data.apps) || app.id;
                  const anchor = `application-access-${app.id}`;
                  const rows = people.map((person) => ({
                    person,
                    ...accessEstimate(data.book, app, person),
                  }));
                  const results = () =>
                    rows.map(({ person, verdict: value, reason }) => (
                      <div className={styles.estimate} key={person.id}>
                        <a
                          id={group ? undefined : anchor}
                          className={styles.subject}
                          href={group ? `/admin/users/${person.id}` : `/admin/clients/${app.id}`}
                        >
                          {group ? person.name : name}
                          {group && <small>{person.username || short(person.id)}</small>}
                        </a>
                        <Status tone={accessTones[value]}>{verdict[value]}</Status>
                        <span className={styles.reason}>{reason}</span>
                        <div className={styles.actions}>
                          <a
                            className="adm-link"
                            href={`/admin/tests?${new URLSearchParams({ app: app.id, user: person.id })}`}
                            aria-label={`测试访问 · ${person.username || person.name} · ${name}`}
                          >
                            测试访问
                          </a>
                          <a
                            className="adm-link"
                            href={accessLog(person.id, app.id, group?.key)}
                            aria-label={`访问记录 · ${person.username || person.name} · ${name}`}
                          >
                            访问记录
                          </a>
                        </div>
                      </div>
                    ));
                  if (!group) return <div key={app.id}>{results()}</div>;
                  const counts = rows.reduce(
                    (counts, row) => {
                      counts[row.verdict]++;
                      return counts;
                    },
                    { allow: 0, deny: 0, verify: 0, unknown: 0 },
                  );
                  return (
                    <MemberResults
                      key={app.id}
                      anchor={anchor}
                      name={name}
                      counts={counts}
                      render={results}
                    />
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}
    </Loading>
  );
}

function MemberResults({
  anchor,
  name,
  counts,
  render,
}: {
  anchor: string;
  name: string;
  counts: Record<keyof typeof verdict, number>;
  render: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary id={anchor}>
        <strong>{name}</strong>
        <small>
          {(Object.keys(counts) as (keyof typeof counts)[])
            .filter((key) => counts[key] > 0)
            .map((key) => `${verdict[key]} ${counts[key]}`)
            .join(" · ")}
        </small>
        <ChevronRight aria-hidden />
      </summary>
      {open && render()}
    </details>
  );
}

function MembershipImpact({
  person,
  review,
  expiry,
}: {
  person: Pick<User, "id" | "name">;
  review: ReturnType<typeof membershipReview>;
  expiry: boolean;
}) {
  const { rows, results, conflict } = review;
  const failed = results.filter((test) => !test.passed);
  const { gained, lost, changes, unchanged } = membershipImpact(review);
  function entry({ app, before, after, shadowed }: (typeof rows)[number]) {
    return (
      <div className={styles.impact} key={app.id}>
        <a
          className="adm-link"
          target="_blank"
          rel="noopener noreferrer"
          href={`/admin/tests?${new URLSearchParams({ app: app.id, user: person.id, network: "private", proof: "verified" })}`}
        >
          {app.name || app.id}
          <span className="sr-only">（在新标签页测试当前策略）</span>
        </a>
        <span data-loss={lost.has(app.id)}>
          {verdict[before.verdict]} → {verdict[after.verdict]}
        </span>
        <small>
          {before.reason === after.reason ? after.reason : `${before.reason} → ${after.reason}`}
        </small>
        {!!shadowed.length && (
          <>
            <Notice danger message={shadowed.join(" ")} />
            <a
              className="adm-link"
              target="_blank"
              rel="noopener noreferrer"
              href={`/admin/clients/${app.id}?tab=access`}
            >
              检查策略顺序<span className="sr-only">（新标签页）</span>
            </a>
          </>
        )}
      </div>
    );
  }
  const next = expiry ? "到期后" : "调整后";
  return (
    <div className={styles.review}>
      {conflict && (
        <Notice
          danger
          message={
            conflict === "policy_shadowed"
              ? "此变更会使阻止规则失效。请先检查策略顺序。"
              : "此变更会导致回归测试失败。请返回编辑。"
          }
        />
      )}
      <h2>{next}的访问变化</h2>
      <small>
        假设已连接私网并完成本次双重验证。
        {expiry && "按当前策略模拟到期时移出此组，其他分组保持不变。"}
      </small>
      <p>
        预计新增 {gained} 个应用的访问权限，失去 {lost.size} 个。
      </p>
      {changes.map(entry)}
      {!!unchanged.length && (
        <details className={styles.unchanged}>
          <summary>访问结果与依据未变的应用（{unchanged.length}）</summary>
          {unchanged.map(entry)}
        </details>
      )}
      {!rows.length && <p>暂无可判断的应用。</p>}
      <h2>已保存的回归测试</h2>
      <p>
        {results.length
          ? `按各自保存的条件检查，${results.length - failed.length} 项通过，${failed.length} 项未通过。`
          : "此用户暂无已保存的测试。"}
      </p>
      {failed.map((test) => (
        <div key={test.id}>
          <a
            className="adm-link"
            target="_blank"
            rel="noopener noreferrer"
            href={`/admin/tests?case=${test.id}`}
          >
            {test.name}
            <span className="sr-only">（新标签页）</span>
          </a>
          <p className="text-destructive">
            {test.failedNow ? `${next}失败` : "调整前也未通过"} · 预期
            {verdict[test.expected]}，实际
            {verdict[test.verdict]} · {test.reason}
          </p>
        </div>
      ))}
      {!conflict && <small>尚未保存。确认后，如需验证身份，系统会提示你继续。</small>}
    </div>
  );
}

function useMembershipReview(discard: () => void) {
  const { confirm, refresh } = useAdmin();
  const onAccessLost = useContext(ResourceAccessLost);
  const [blocked, setBlocked] = useState<ReactNode>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
  }
  async function check(user: User, groups: string[], command: Command, expiry = false) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const data = await api<Snapshot>("admin/policies", {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const person = currentMember(data.people, user);
      if (!person) {
        setBlocked(
          <>
            <Notice danger message="成员信息已变化，请刷新后重新检查。" />
            <Button
              variant="outline"
              onClick={() => {
                setBlocked(undefined);
                discard();
                refresh();
              }}
            >
              刷新成员信息
            </Button>
          </>,
        );
        return;
      }
      const impact = membershipReview(data.book, data.apps, person, groups, data.tests);
      const review = (
        <>
          {command.review}
          <MembershipImpact person={person} review={impact} expiry={expiry} />
        </>
      );
      if (impact.conflict) setBlocked(review);
      else confirm({ ...command, review });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (
        onAccessLost &&
        error instanceof ApiIssue &&
        (error.status === 401 || error.status === 403)
      ) {
        onAccessLost(error.detail.code);
        return;
      }
      setBlocked(
        <>
          <Notice
            danger
            message={
              error instanceof ApiIssue && error.detail.code === "unavailable"
                ? "暂时无法加载访问策略，请重试。"
                : explain(error)
            }
          />
          <Button
            variant="outline"
            onClick={() => {
              setBlocked(undefined);
              void check(user, groups, command, expiry);
            }}
          >
            重新检查
          </Button>
        </>,
      );
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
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
  return { check, busy, problem, cancel };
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
  const { check, busy, problem } = useMembershipReview(close);
  const [selected, select] = useState(user.groups);
  const changed = groups.filter(
    (group) => selected.includes(group.key) !== user.groups.includes(group.key),
  );
  const names = (keys: string[]) => keys.map((key) => groupLabel(groups, key)).join("、") || "无";
  const oversized = selected.length > 100;
  const unknown = user.groups.some((key) => !groups.some((group) => group.key === key));
  function review() {
    const affected = new Map(
      changed.flatMap((group) =>
        group.clients.map((client) => [client.id, client.name || client.id] as const),
      ),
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
            ["关联应用", [...affected.values()].join("、") || "无"],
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
                {user.expirations?.[group.key] && <small>{membershipTerm(user, group.key)}</small>}
              </span>
            </FieldLabel>
            <Checkbox
              id={`check-${group.key}`}
              disabled={busy || (selected.length >= 100 && !selected.includes(group.key))}
              checked={selected.includes(group.key)}
              onCheckedChange={(checked) =>
                select(checked ? [...selected, group.key] : selected.filter((k) => k !== group.key))
              }
            />
          </Field>
        ))}
      </FieldSet>
      {!groups.length && (
        <p>
          暂无权限组。
          <a className="adm-link" href="/admin/groups">
            管理权限组
          </a>
        </p>
      )}
      {selected.length >= 100 && (
        <p role="alert">每位用户最多加入 100 个权限组。请取消勾选多余的组。</p>
      )}
      {unknown && <p role="alert">权限组信息已变化，请刷新后重新核对。</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button
          aria-disabled={busy}
          disabled={!changed.length || unknown || oversized}
          onClick={review}
        >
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
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<string[]>([]);
  const [editing, setEditing] = useState<User>();
  const { check, busy, problem, cancel } = useMembershipReview(() => setEditing(undefined));
  function closeEditor() {
    cancel();
    setEditing(undefined);
  }
  function clearSearch() {
    setQuery("");
    setPages([]);
  }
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
    const when = limited ? localExpiry(d.toISOString()) : "长期有效";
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
              ["原有效期", membershipTerm(editing, group.key)],
              ["调整为", when],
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
        back: "返回编辑",
      },
      limited,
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
        ? "新成员默认长期有效。添加后可设置有效期。若失去访问资格，系统会撤回对应授权。平台角色不变。"
        : "移出后，用户可访问的应用可能变化。若失去访问资格，系统会撤回对应授权。平台角色不变。",
      review: (
        <Details
          items={[
            ["用户", person.name],
            ["权限组", group.name],
            ["有效期", add ? "长期有效" : membershipTerm(person, group.key)],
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
      {editing && (
        <Task
          open
          close={closeEditor}
          title="设置有效期"
          description={`${editing.name} / ${group.name}`}
        >
          <form className="adm-form" onSubmit={reviewTerm}>
            <FieldGroup className={styles.term}>
              <Field>
                <FieldLabel htmlFor="member-term">有效期</FieldLabel>
                <Choice
                  id="member-term"
                  label="有效期"
                  disabled={busy}
                  value={limited ? "date" : "never"}
                  onChange={(e) => limit(e.target.value === "date")}
                  items={{ date: "指定日期和时间", never: "长期有效" }}
                />
                <small>当前为{membershipTerm(editing, group.key)}</small>
              </Field>
              {limited ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="member-until">
                      到期时间（{Intl.DateTimeFormat().resolvedOptions().timeZone}）
                    </FieldLabel>
                    <Input
                      id="member-until"
                      type="datetime-local"
                      required
                      disabled={busy}
                      aria-invalid={!!error}
                      aria-describedby={error ? "member-error" : undefined}
                      value={date}
                      onChange={(e) => {
                        setDate(e.target.value);
                        warn("");
                      }}
                    />
                    {error && (
                      <p role="alert" id="member-error" className="text-destructive">
                        {error}
                      </p>
                    )}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="member-note">备注（可选）</FieldLabel>
                    <Input
                      id="member-note"
                      maxLength={128}
                      disabled={busy}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </Field>
                  <small>
                    到期后，系统将按剩余权限组重新检查访问资格。查看影响不会立即移出成员。
                  </small>
                </>
              ) : (
                <small>
                  {editing.expirations?.[group.key]
                    ? "保存后将清除到期时间和备注。"
                    : "该成员已经长期有效。"}
                </small>
              )}
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeEditor}>
                取消
              </Button>
              <Button
                aria-disabled={busy}
                disabled={!limited && !editing.expirations?.[group.key]}
                type="submit"
              >
                {busy ? "检查中…" : "查看影响"}
              </Button>
            </DialogFooter>
          </form>
        </Task>
      )}
      {problem}
      <form
        method="post"
        autoComplete="off"
        key={query}
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          setQuery(fields(e.currentTarget).q?.trim() ?? "");
          setPages([]);
        }}
      >
        <Search
          label={add ? "查找用户" : "查找组内成员"}
          placeholder={add ? "姓名、用户名或邮箱" : "查找组内成员"}
          submit="查找"
          disabled={busy}
          defaultValue={query}
          onChange={(e) => {
            if (!e.target.value) clearSearch();
          }}
        />
      </form>
      {busy && !editing && (
        <div className="adm-between">
          <span role="status">正在检查成员变更…</span>
          <button className="adm-link" type="button" onClick={cancel}>
            取消检查
          </button>
        </div>
      )}
      <Loading {...result} skeleton={<RowPlaceholders people />}>
        {data &&
          (!data.items.length ? (
            <div className={styles.empty}>
              <Nothing title={query ? "没有匹配的用户" : add ? "暂无可添加的用户" : "暂无成员"} />
              {query && (
                <Button variant="outline" onClick={clearSearch}>
                  清空搜索
                </Button>
              )}
            </div>
          ) : (
            <div className={`adm-rows ${styles.members}`}>
              {data.items.map((user) => {
                const included = user.groups.includes(group.key);
                const expiry = user.expirations?.[group.key];
                return (
                  <div className="adm-row" key={user.id}>
                    <a href={`/admin/users/${user.id}`} className="adm-grow">
                      <AvatarName
                        name={user.name}
                        subtitle={
                          <>
                            {user.username || short(user.id)}
                            {included && (
                              <span className={styles.termLabel} data-temporary={!!expiry}>
                                {membershipTerm(user, group.key)}
                              </span>
                            )}
                          </>
                        }
                      />
                    </a>
                    <div className={styles.actions}>
                      {!add && (
                        <button
                          type="button"
                          className="adm-link"
                          disabled={busy || result.refreshing || user.expirations === undefined}
                          aria-label={`${user.name} · 设置有效期`}
                          onClick={() => editTerm(user)}
                        >
                          {expiry ? "改有效期" : "设置有效期"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="adm-link"
                        data-danger={!add}
                        aria-disabled={busy}
                        disabled={(add && included) || result.refreshing}
                        onClick={() => change(user)}
                      >
                        {add ? (
                          included ? (
                            "已加入"
                          ) : (
                            "添加"
                          )
                        ) : (
                          <>
                            <span className="adm-wide">移出权限组</span>
                            <span className="adm-narrow">移除</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
      </Loading>
      {preview ? (
        <button className="adm-link" type="button" disabled={busy} onClick={() => choose("all")}>
          查看完整名单
          <ArrowRight aria-hidden />
        </button>
      ) : (
        <>
          {data && (!!pages.length || data.nextCursor) && (
            <div className="adm-between">
              <Button
                variant="outline"
                disabled={busy || !pages.length}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                上一页
              </Button>
              <span>第 {pages.length + 1} 页</span>
              <Button
                variant="outline"
                disabled={busy || !data.nextCursor}
                onClick={() => {
                  if (data?.nextCursor) setPages([...pages, data.nextCursor]);
                }}
              >
                下一页
              </Button>
            </div>
          )}
          {!add && (
            <button
              className="adm-link"
              type="button"
              disabled={busy}
              onClick={() => choose("add")}
            >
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
        placeholder="搜索名称或组标识"
        value={query}
        onChange={(e) => filter(e.target.value)}
      />
      {visible.length ? (
        <div className={styles.groupList}>
          <div aria-hidden="true">
            <span>权限组</span>
            <span>成员</span>
            <span>应用引用</span>
          </div>
          {visible.map((g) => (
            <button
              type="button"
              key={g.key}
              aria-pressed={current?.key === g.key}
              onClick={() => select(g.key)}
            >
              <span className="adm-label">
                <strong>{g.name}</strong>
                <small>{g.key}</small>
              </span>
              <span>{g.members} 人</span>
              <span>
                {g.clients.length} 个<span className="sr-only">应用</span>
              </span>
              <ChevronRight aria-hidden />
            </button>
          ))}
        </div>
      ) : (
        <div className={styles.empty}>
          <Nothing title="没有匹配的权限组" />
          <Button variant="outline" onClick={() => filter("")}>
            清空搜索
          </Button>
        </div>
      )}
    </>
  );
}

export function Groups() {
  const { revision, message } = useAdmin();
  const params = useSearchParams();
  const result = useResource<{ items: Group[] }>("admin/groups", revision);
  const [mode, setMode] = useState<"new" | "rename" | "all" | "add" | "switch">();
  const groups = result.data?.items;
  const current = groups && groupForLink(groups, params);
  const close = () => setMode(undefined);
  function select(key: string) {
    window.history.replaceState(null, "", `/admin/groups?group=${encodeURIComponent(key)}`);
    close();
  }
  const showMembers = mode === "all" || mode === "add";
  return (
    <Screen page="groups" title="权限组">
      <div className="adm-between flex-wrap">
        <DirectoryTabs page="groups" />
        <Button variant="outline" onClick={() => setMode("new")}>
          <Plus data-icon="inline-start" />
          新建权限组
        </Button>
      </div>
      <Loading {...result} skeleton={<GroupsSkeleton />}>
        {groups && (current || !result.refreshing) && (
          <div className={current ? styles.groupLayout : "adm-stack"}>
            {!current && (
              <section className={`adm-card ${styles.empty}`}>
                {params.has("group") ? (
                  <>
                    <Nothing
                      title="未找到此权限组"
                      hint="链接无效或权限组已不存在。请从目录重新选择。"
                    />
                    <a className="adm-link" href="/admin/groups">
                      查看全部权限组
                    </a>
                  </>
                ) : (
                  <Nothing title="暂无权限组" hint="新建权限组后可添加成员。" />
                )}
              </section>
            )}
            {!!groups.length && (
              <section className={`adm-card ${current ? "adm-wide" : ""}`}>
                <div className="adm-between">
                  <h2>全部权限组</h2>
                  <small>{groups.length} 个</small>
                </div>
                <GroupList groups={groups} current={current} select={select} />
                <a className="adm-link" href="/admin/users">
                  <ArrowLeft aria-hidden />
                  查看全部用户
                </a>
              </section>
            )}
            {current && (
              <div className="adm-stack" key={current.key}>
                <section className={`adm-card adm-selected-group ${styles.groupSummary}`}>
                  <div className="adm-between">
                    <div className="adm-label">
                      <h2 title={current.key}>{current.name}</h2>
                      <small>
                        {current.members} 位成员 · {current.clients.length} 个应用引用
                      </small>
                    </div>
                    <Button
                      variant="outline"
                      onClick={() => setMode("switch")}
                      className="adm-narrow"
                    >
                      <ChevronsUpDown data-icon="inline-start" />
                      切换权限组
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setMode("rename")}
                      className="adm-wide"
                    >
                      <PenLine data-icon="inline-start" />
                      重命名
                    </Button>
                  </div>
                  <div className={styles.references}>
                    <AppWindow aria-hidden />
                    {current.clients.length ? (
                      current.clients.map((client) => (
                        <a
                          key={client.id}
                          className="adm-link"
                          href={`/admin/clients/${client.id}?tab=access`}
                        >
                          {client.name || short(client.id)}
                          {!client.enabled && "（已停用）"}
                        </a>
                      ))
                    ) : (
                      <small>暂无关联应用</small>
                    )}
                    <button
                      type="button"
                      className="adm-link adm-end adm-narrow"
                      onClick={() => setMode("rename")}
                    >
                      重命名
                    </button>
                  </div>
                </section>
                <section className="adm-card">
                  <div className="adm-between">
                    <h2>组内成员</h2>
                    <Button onClick={() => setMode("add")}>
                      <Plus data-icon="inline-start" />
                      添加成员
                    </Button>
                  </div>
                  <MemberList group={current} mode="preview" choose={setMode} />
                </section>
                <ApplicationAccess group={current} />
                <a className="adm-link" href="/admin/deliveries">
                  查看操作与通知
                  <ArrowRight aria-hidden />
                </a>
              </div>
            )}
          </div>
        )}
      </Loading>
      {(mode === "new" || (mode === "rename" && current)) && (
        <GroupEditor
          key={mode === "new" ? "new" : current?.key}
          group={mode === "new" ? undefined : current}
          close={close}
          done={select}
        />
      )}
      {current && groups && (
        <Task open={mode === "switch"} close={close} title="切换权限组">
          <GroupList groups={groups} current={current} select={select} />
        </Task>
      )}
      {current && showMembers && (
        <Task open close={close} title={mode === "add" ? "添加成员" : "全部组成员"}>
          <Details items={[["所选组", `${current.name} · ${current.members} 位成员`]]} />
          {message && <Notice message={message.text} reference={message.reference} />}
          <MemberList key={`${current.key}.${mode}`} group={current} mode={mode} choose={setMode} />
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
    <div className={styles.groupLayout}>
      <section className="adm-card adm-wide">
        <h2>全部权限组</h2>
        <Placeholder className="sk-field" />
        <RowPlaceholders />
      </section>
      <div className="adm-stack">
        <section className={`adm-card ${styles.groupSummary}`}>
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
          <Placeholder className="sk-sub" />
        </section>
        <section className="adm-card">
          <div className="adm-between">
            <h2>组内成员</h2>
            <Placeholder className="sk-action" />
          </div>
          <Placeholder className="sk-field" />
          <RowPlaceholders people />
        </section>
        <AccessSkeleton group />
      </div>
    </div>
  );
}
