"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import { Detail, Icon, Initial, More, Panel, Row, StatusBadge } from "./common";
import {
  type ProfileChange,
  type ProfileEdit,
  type ProfileUpdate,
  profileChanges,
  profileFields,
  publicFields,
  reconcileProfile,
} from "./profile-edit";
import type { Profile } from "./sections";

async function crop(file: File) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 5 * 1024 * 1024) throw new Error();
  const image = await createImageBitmap(file);
  try {
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 96;
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      96,
      96,
    );
    return canvas.toDataURL("image/png");
  } finally {
    image.close();
  }
}
export function ProfileSettings({
  profile,
  update,
  appearance,
  changed: reportEdits,
  sessionChanged,
}: {
  changed: (dirty: boolean) => void;
  sessionChanged: () => void;
  profile: Profile;
  update: (value: ProfileUpdate) => void;
  appearance: ReactNode;
}) {
  const [edit, setEdit] = useState(() => publicFields(profile));
  const { name, username, avatar } = edit;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const [uncertain, setUncertain] = useState<ProfileChange>();
  const [conflicts, setConflicts] = useState<(keyof ProfileEdit)[]>([]);
  const upload = useRef<HTMLInputElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (conflicts.length) review.current?.focus();
  }, [conflicts]);
  const changes = profileChanges(profile, edit);
  const changed = Object.keys(changes).length > 0;
  const locked = busy || !!uncertain || conflicts.length > 0;
  useEffect(() => {
    reportEdits(changed);
    if (!changed) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed, reportEdits]);

  function receive(result: ProfileUpdate, body: ProfileChange) {
    const next = reconcileProfile(profile, edit, result);
    setEdit(next.edit);
    setConflicts(next.conflicts);
    setUncertain(undefined);
    update(result);
    const applied = (Object.keys(body) as (keyof ProfileChange)[]).every(
      (key) => result[key] === body[key],
    );
    if (applied) {
      setNotice(
        body.loginAlerts === undefined
          ? "个人资料已更新。"
          : result.loginAlerts
            ? "已开启登录提醒。"
            : "已关闭登录提醒。",
      );
    } else if (!next.conflicts.length) {
      setIssue(
        body.loginAlerts === undefined
          ? "更改尚未保存。已保留你的输入，请重新保存。"
          : "登录提醒尚未更改，请重试。",
      );
    }
  }

  async function checkResult(body: ProfileChange) {
    setIssue("");
    setBusy(true);
    try {
      const latest = await api<Profile>("me/profile");
      if (latest.context !== profile.context) return sessionChanged();
      receive(latest, body);
    } catch (error) {
      if (error instanceof ApiIssue && error.rejectsSession) return sessionChanged();
      setUncertain(body);
      setIssue("暂时无法确认保存结果。请在网络恢复后核对，输入会保留在本页。");
    } finally {
      setBusy(false);
    }
  }

  async function save(body: ProfileChange) {
    if (locked) return;
    setBusy(true);
    setIssue("");
    setNotice("");
    try {
      const result = await api<ProfileUpdate>("me/profile", {
        method: "PATCH",
        version: profile.version,
        body,
      });
      receive(result, body);
    } catch (error) {
      if (error instanceof ApiIssue) {
        if (error.rejectsSession) return sessionChanged();
        if (!error.status || error.status === 412 || error.status >= 500) {
          await checkResult(body);
          return;
        }
      }
      setIssue(
        error instanceof ApiIssue && error.detail.code === "username_taken"
          ? "这个用户名已被使用，请换一个。"
          : explain(error),
      );
    } finally {
      setBusy(false);
    }
  }
  function cancel() {
    setEdit(publicFields(profile));
    setIssue("");
    setNotice("");
    setConflicts([]);
  }
  function acceptLatest() {
    const fresh = publicFields(profile);
    setEdit({ ...edit, ...Object.fromEntries(conflicts.map((key) => [key, fresh[key]])) });
    setConflicts([]);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed) void save(changes);
  }
  const email = profile.changing ? "查看邮箱变更" : profile.confirmed ? "更换邮箱" : "添加邮箱";
  const mailPath = "/account/security?edit=email";
  return (
    <>
      {notice && <Notice message={notice} />}
      {issue && <Notice danger message={issue} />}
      {uncertain && (
        <Button
          className="justify-self-start"
          disabled={busy}
          variant="outline"
          onClick={() => checkResult(uncertain)}
        >
          {busy ? "正在核对…" : "核对保存结果"}
        </Button>
      )}
      {conflicts.length > 0 && (
        <Panel title="资料已在其他页面更改">
          <p role="alert">请核对以下最新资料。保留本页输入后，仍需手动保存。</p>
          {conflicts.map((key) => (
            <div className="ac-row" key={key}>
              <strong>{profileFields[key]}</strong>
              {key === "avatar" ? (
                <Initial name={profile.name} avatar={profile.avatar} />
              ) : (
                <bdi>{profile[key]}</bdi>
              )}
            </div>
          ))}
          <div className="ac-actions">
            <Button ref={review} variant="outline" onClick={() => setConflicts([])}>
              保留我的输入
            </Button>
            <Button onClick={acceptLatest}>采用最新值</Button>
          </div>
        </Panel>
      )}
      <div className="ac-columns ac-profile">
        <Panel title="公开资料">
          <form className="ac-stack" method="post" onSubmit={submit}>
            <div className="ac-row ac-profile-heading">
              <Initial name={name} avatar={avatar} />
              <Detail title="头像" detail="图片会自动居中裁剪为正方形。" />
              <input
                hidden
                type="file"
                aria-label="上传头像"
                accept="image/png,image/jpeg,image/webp"
                ref={upload}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  e.target.value = "";
                  setBusy(true);
                  setIssue("");
                  setNotice("");
                  try {
                    setEdit({ ...edit, avatar: await crop(file) });
                  } catch {
                    setIssue("无法使用这张图片。请换用不超过 5 MB 的 PNG、JPEG 或 WebP 图片。");
                  } finally {
                    setBusy(false);
                  }
                }}
              />
              <button
                type="button"
                className="ac-link"
                disabled={locked}
                onClick={() => upload.current?.click()}
              >
                更换
              </button>
              {avatar && (
                <button
                  className="ac-link"
                  type="button"
                  disabled={locked}
                  onClick={() => setEdit({ ...edit, avatar: null })}
                >
                  移除
                </button>
              )}
            </div>
            <Field>
              <FieldLabel htmlFor="display-name">显示名称</FieldLabel>
              <Input
                id="display-name"
                required
                maxLength={60}
                value={name}
                disabled={locked}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                autoComplete="name"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="handle">用户名</FieldLabel>
              <Input
                id="handle"
                required={!!profile.username}
                maxLength={30}
                minLength={3}
                pattern="[a-zA-Z0-9._]{3,30}"
                autoCapitalize="none"
                autoComplete="username"
                value={username}
                disabled={locked}
                onChange={(e) => setEdit({ ...edit, username: e.target.value })}
              />
              <p>限 3–30 个字符，可用英文字母、数字、点和下划线。字母会转为小写，账户标识不变。</p>
            </Field>
            <div className="ac-actions">
              <Button
                type="button"
                variant="outline"
                disabled={locked || !changed}
                onClick={cancel}
              >
                取消
              </Button>
              <Button type="submit" disabled={!name.trim() || locked || !changed}>
                {busy ? "处理中…" : "保存"}
              </Button>
            </div>
          </form>
        </Panel>
        <aside className="ac-stack">
          <Panel title="联系邮箱">
            <p>
              {profile.changing
                ? "请到新邮箱查收确认邮件。"
                : profile.email || "尚未添加邮箱。验证后可用邮箱验证码登录。"}
            </p>
            {profile.mail || profile.changing ? (
              <More href={mailPath}>{email}</More>
            ) : (
              <p>暂未启用邮件服务。</p>
            )}
          </Panel>
          <Panel title="偏好设置">
            <div className="ac-rows">
              {appearance}
              <Row
                icon={<Icon name="bell" />}
                title="登录提醒"
                detail={
                  profile.mail
                    ? profile.confirmed
                      ? "在新设备或新浏览器登录时接收邮件提醒。"
                      : "验证邮箱后可开启。"
                    : "暂未启用邮件服务。"
                }
                trailing={
                  <StatusBadge tone={profile.loginAlerts ? "success" : "neutral"}>
                    {profile.loginAlerts ? "已开启" : "未开启"}
                  </StatusBadge>
                }
                href={profile.mail && !profile.confirmed ? mailPath : undefined}
                onClick={
                  profile.mail && profile.confirmed && !locked
                    ? () => save({ loginAlerts: !profile.loginAlerts })
                    : undefined
                }
              />
            </div>
          </Panel>
        </aside>
      </div>
    </>
  );
}
