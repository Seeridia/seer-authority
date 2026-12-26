"use client";

import {
  ArrowRight,
  ContactRound,
  Mail,
  MailCheck,
  PenLine,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import {
  Detail,
  GithubMark,
  Initial,
  Note,
  PageHeader,
  Panel,
  Row,
  StatusBadge,
  Task,
  TaskActions,
} from "./common";
import type { Profile } from "./sections";

type FieldName = "name" | "username";
type Update = Pick<Profile, "name" | "username" | "version">;

function EditProfile({
  profile,
  field,
  close,
  save,
}: {
  profile: Profile;
  field: FieldName;
  close: () => void;
  save: (data: Update) => void;
}) {
  const [value, setValue] = useState(profile[field] ?? "");
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [conflict, setConflict] = useState(false);
  const username = field === "username";
  const label = username ? "用户名" : "显示名称";
  const id = username ? "handle" : "display-name";
  const trimmed = username ? value.trim().toLowerCase() : value.trim();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict || !trimmed || trimmed === profile[field]) return;
    setBusy(true);
    setIssue("");
    try {
      const result = await api<Update>("me/profile", {
        method: "PATCH",
        version: profile.version,
        body: { [field]: trimmed },
      });
      save(result);
    } catch (error) {
      setIssue(
        error instanceof ApiIssue && error.detail.code === "username_taken"
          ? "这个用户名已被使用，请换一个。"
          : explain(error),
      );
      setConflict(
        error instanceof ApiIssue && ([0, 412].includes(error.status) || error.status >= 500),
      );
      setBusy(false);
    }
  }
  return (
    <Task
      title={`修改${label}`}
      close={close}
      busy={busy}
      description={
        username
          ? "用户名可用于登录。使用 3–30 个英文字母、数字、点或下划线，字母会转为小写。"
          : "此名称会显示在你允许访问基本资料的应用中。"
      }
    >
      <form method="post" onSubmit={submit}>
        <Field>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Input
            id={id}
            name={field}
            value={value}
            autoComplete={username ? "username" : "name"}
            autoCapitalize={username ? "none" : "words"}
            spellCheck={false}
            minLength={username ? 3 : 1}
            maxLength={username ? 30 : 60}
            pattern={username ? "[a-zA-Z0-9._]{3,30}" : undefined}
            required
            disabled={busy || conflict}
            aria-invalid={!!issue}
            onChange={(event) => {
              setValue(event.target.value);
              setIssue("");
            }}
          />
        </Field>
        {issue && <Notice danger message={issue} />}
        {conflict ? (
          <Button type="button" variant="outline" onClick={() => location.reload()}>
            重新加载
          </Button>
        ) : (
          <TaskActions
            busy={busy}
            cancel={close}
            label="保存更改"
            disabled={!trimmed || trimmed === profile[field]}
          />
        )}
      </form>
    </Task>
  );
}

export function ProfileSettings({
  profile,
  update,
}: {
  profile: Profile;
  update: (value: Profile) => void;
}) {
  const [edit, setEdit] = useState<FieldName>();
  const [notice, setNotice] = useState("");
  const [joined, setJoined] = useState(profile.createdAt.slice(0, 10));
  useEffect(
    () => setJoined(new Date(profile.createdAt).toLocaleDateString("zh-CN", { dateStyle: "long" })),
    [profile.createdAt],
  );
  const needsMail = !profile.email && !profile.changing && profile.mail;
  const mailAction = profile.changing ? "查看进度" : profile.email ? "更换邮箱" : "添加邮箱";
  const mailLink = profile.mail || profile.changing ? "/account/security?edit=email" : undefined;
  const mailBadge = profile.changing ? (
    <StatusBadge tone="warning">待确认</StatusBadge>
  ) : profile.confirmed && profile.email ? (
    <StatusBadge>已确认</StatusBadge>
  ) : null;
  const mailDescription = profile.changing
    ? "请检查新邮箱。确认前会暂停新的应用授权，确认后请重新登录。"
    : !profile.mail
      ? "当前未启用邮件服务，暂时无法修改联系邮箱。"
      : profile.email && !profile.password
        ? "此邮箱可接收安全提醒。设置登录密码后，才能通过邮箱重置密码。"
        : profile.email
          ? "用于登录、找回密码和接收重要安全提醒。新邮箱确认前，原有邮箱依然有效。"
          : profile.password
            ? "确认邮箱后，可以通过邮件重置密码并接收安全提醒。"
            : "确认邮箱后可以接收安全提醒。若要通过邮箱重置密码，请先设置登录密码。";
  return (
    <>
      <PageHeader title="个人资料" description="决定其他应用看见的名称，管理接收验证邮件的地址。" />
      {notice && <Notice message={notice} />}
      <div className="ac-columns">
        <div className="ac-stack">
          <Panel title="基本资料" className="ac-desktop">
            <div className="ac-profile-name">
              <Initial name={profile.name} />
              <Detail title={<bdi>{profile.name}</bdi>} detail="将显示在你允许访问资料的应用中。" />
              <Button variant="outline" onClick={() => setEdit("name")}>
                <PenLine aria-hidden="true" />
                修改名称
              </Button>
            </div>
            <dl className="ac-properties">
              <div>
                <dt>用户名</dt>
                <dd className="font-mono">
                  <bdi>{profile.username || "未设置"}</bdi>
                </dd>
                <Button
                  variant="link"
                  size="sm"
                  aria-label="修改用户名"
                  onClick={() => setEdit("username")}
                >
                  修改
                </Button>
              </div>
              <div>
                <dt>账户创建于</dt>
                <dd>
                  <time dateTime={profile.createdAt}>{joined}</time>
                </dd>
              </div>
            </dl>
          </Panel>
          <div className="ac-profile-heading ac-mobile">
            <Initial name={profile.name} />
            <h1>
              <bdi>{profile.name}</bdi>
            </h1>
          </div>
          <Panel className="ac-list ac-mobile">
            <Row
              title="显示名称"
              icon={<UserRound />}
              tone="neutral"
              detail={<bdi>{profile.name}</bdi>}
              label="修改名称"
              onClick={() => setEdit("name")}
            />
            <Row
              title="用户名"
              icon={<ContactRound />}
              tone="neutral"
              detail={<bdi>{profile.username || "未设置"}</bdi>}
              label="修改用户名"
              onClick={() => setEdit("username")}
            />
          </Panel>
          <Panel title="联系邮箱" className="ac-desktop">
            <div className="ac-profile-mail">
              {profile.confirmed ? (
                <MailCheck aria-hidden="true" className="text-success" />
              ) : (
                <Mail aria-hidden="true" className="text-muted-foreground" />
              )}
              <strong>
                <bdi>{profile.email || "未添加"}</bdi>
              </strong>
              {mailBadge}
              {mailLink && (
                <Button variant="outline" nativeButton={false} render={<a href={mailLink} />}>
                  {mailAction}
                </Button>
              )}
            </div>
            <p>{mailDescription}</p>
          </Panel>
          <h2 className="ac-mobile">联系邮箱</h2>
          <Panel className="ac-list ac-mobile">
            <Row
              title={profile.email ? "当前邮箱" : "联系邮箱"}
              detail={<bdi>{profile.email || "未添加"}</bdi>}
              tone={profile.confirmed ? "success" : "info"}
              icon={<Mail />}
              href={mailLink}
              trailing={mailBadge}
            />
          </Panel>
          <Note className="ac-mobile">
            {profile.confirmed && profile.password && profile.mail && !profile.changing
              ? "确认新邮箱前，旧邮箱仍可用于登录。新授权会暂停。"
              : mailDescription}
          </Note>
          <Button
            className="ac-mobile"
            nativeButton={false}
            render={<a href="/account/security" />}
            variant="outline"
          >
            <ShieldCheck aria-hidden="true" />
            管理登录方式
          </Button>
        </div>
        <aside className="ac-stack ac-desktop">
          <Panel title="共享给应用的资料">
            <div className="ac-shared">
              <p>应用只能访问你已同意提供的资料。可逐项查看权限和上次授权时间。</p>
              <span>
                <ContactRound aria-hidden="true" />
                唯一账户标识
              </span>
              <span>
                <UserRound aria-hidden="true" />
                用户名与显示名称
              </span>
              <span>
                <Mail aria-hidden="true" />
                邮箱和确认状态
              </span>
              <a className="ac-link" href="/account/consents">
                <ArrowRight aria-hidden="true" />
                检查已授权应用
              </a>
            </div>
          </Panel>
          {profile.github && (
            <div className="ac-guide">
              <h2>
                <GithubMark />
                {needsMail ? "刚用 GitHub 注册？" : "使用 GitHub 登录"}
              </h2>
              <p>
                {needsMail
                  ? "通过 GitHub 注册时只需用户名。你可以在这里补充邮箱，接收安全提醒。"
                  : "已关联 GitHub。你可以在登录与安全中管理关联，或添加其他登录方式。"}
              </p>
              <a className="ac-link" href={needsMail ? mailLink : "/account/security"}>
                <ArrowRight aria-hidden="true" />
                {needsMail ? "补充邮箱" : "管理登录方式"}
              </a>
            </div>
          )}
        </aside>
      </div>
      {edit && (
        <EditProfile
          profile={profile}
          field={edit}
          close={() => setEdit(undefined)}
          save={(result) => {
            update({ ...profile, ...result });
            setEdit(undefined);
            setNotice("个人资料已更新。");
          }}
        />
      )}
    </>
  );
}
