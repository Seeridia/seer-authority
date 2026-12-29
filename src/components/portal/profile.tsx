"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import { Detail, Icon, Initial, More, Panel, Row, StatusBadge, Task } from "./common";
import type { Profile } from "./sections";

const modes = {
  system: ["跟随系统", "monitor-choice"],
  light: ["浅色", "sun"],
  dark: ["深色", "moon-choice"],
} as const;
type Mode = keyof typeof modes;
function Appearance() {
  const [mode, setMode] = useState<Mode>("system");
  const [show, setShow] = useState(false);
  const [local, setLocal] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    function sync() {
      let value: string | null = null;
      try {
        value = localStorage.getItem("seer.mode");
      } catch {
        /* Storage is optional. */
      }
      const mode = value === "dark" || value === "light" ? value : "system";
      setMode(mode);
      document.documentElement.classList.toggle(
        "dark",
        mode === "dark" || (mode === "system" && media.matches),
      );
    }
    sync();
    media.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function select(value: Mode) {
    try {
      if (value === "system") localStorage.removeItem("seer.mode");
      else localStorage.setItem("seer.mode", value);
      setLocal(false);
    } catch {
      setLocal(true);
    }
    setMode(value);
    document.documentElement.classList.toggle(
      "dark",
      value === "dark" ||
        (value === "system" && matchMedia("(prefers-color-scheme: dark)").matches),
    );
    setShow(false);
  }
  return (
    <>
      <Row
        icon={<Icon name="moon" />}
        title="外观"
        detail={modes[mode][0] + (local ? " · 仅此页生效" : "")}
        onClick={() => setShow(true)}
      />
      {show && (
        <Task title="外观" close={() => setShow(false)}>
          <div className="ac-choices">
            {(Object.keys(modes) as Mode[]).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => select(value)}
              >
                <Icon name={modes[value][1]} />
                <strong>{modes[value][0]}</strong>
                <Icon name={mode === value ? "selected" : "chevron"} />
              </button>
            ))}
          </div>
        </Task>
      )}
    </>
  );
}

type Update = Pick<Profile, "name" | "username" | "version" | "avatar" | "loginAlerts">;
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
}: {
  profile: Profile;
  update: (value: Profile) => void;
}) {
  const [avatar, setAvatar] = useState(profile.avatar);
  const [name, setName] = useState(profile.name);
  const [username, setUsername] = useState(profile.username ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const [stale, setStale] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  async function save(body: Partial<Update>) {
    if (busy || stale) return;
    setBusy(true);
    setIssue("");
    setNotice("");
    try {
      const result = await api<Update>("me/profile", {
        method: "PATCH",
        version: profile.version,
        body,
      });
      update({ ...profile, ...result });
      if (body.loginAlerts === undefined) {
        setName(result.name);
        setUsername(result.username ?? "");
        setAvatar(result.avatar);
      }
      setNotice("个人资料已更新。");
    } catch (error) {
      setIssue(
        error instanceof ApiIssue && error.detail.code === "username_taken"
          ? "这个用户名已被使用，请换一个。"
          : explain(error),
      );
      setStale(
        error instanceof ApiIssue && (!error.status || error.status === 412 || error.status >= 500),
      );
    } finally {
      setBusy(false);
    }
  }
  const changes: Partial<Update> = {};
  if (name.trim() !== profile.name) changes.name = name.trim();
  if (username.trim().toLowerCase() !== (profile.username ?? ""))
    changes.username = username.trim();
  if (avatar !== profile.avatar) changes.avatar = avatar;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (Object.keys(changes).length) void save(changes);
  }
  const email = profile.changing ? "查看邮箱变更" : profile.confirmed ? "更换邮箱" : "添加邮箱";
  const mailPath = "/account/security?edit=email";
  return (
    <>
      <h1>个人资料</h1>
      {notice && <Notice message={notice} />}
      {issue && <Notice danger message={issue} />}
      {stale && (
        <Button variant="outline" onClick={() => location.reload()}>
          重新加载
        </Button>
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
                    setAvatar(await crop(file));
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
                disabled={busy}
                onClick={() => upload.current?.click()}
              >
                更换
              </button>
              {avatar && (
                <button
                  className="ac-link"
                  type="button"
                  disabled={busy}
                  onClick={() => setAvatar(null)}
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
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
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
                disabled={busy}
                onChange={(e) => setUsername(e.target.value)}
              />
              <p>限 3–30 个字符，可用英文字母、数字、点和下划线。字母会转为小写，账户标识不变。</p>
            </Field>
            <div className="ac-actions">
              <Button
                nativeButton={false}
                variant="outline"
                render={<a href="/account/overview" />}
              >
                取消
              </Button>
              <Button
                type="submit"
                disabled={!name.trim() || busy || stale || !Object.keys(changes).length}
              >
                保存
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
              <Appearance />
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
                  profile.mail && profile.confirmed && !busy && !stale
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
