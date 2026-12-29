"use client";

import { BookOpen, ChevronRight, CircleCheck, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { url, type Lang } from "@/lib/navigation";
import { Asset } from "./asset";
import { DocLink } from "./preferences";

type Step = "start" | "choose" | "consent" | "done" | "denied";

// A local, isolated example. Do not read a visitor's real account or submit comments.
export function SignInDemo({
  lang,
  guide = false,
  initial = "start",
}: {
  lang: Lang;
  guide?: boolean;
  initial?: Step;
}) {
  const zh = lang === "zh";
  const [step, setStep] = useState<Step>(initial);
  const [profile, share] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (moved.current && step)
      card.current
        ?.querySelector<HTMLElement>("[data-focus]")
        ?.focus({ preventScroll: true });
  }, [step]);
  function move(next: Step) {
    moved.current = true;
    if (next === "start") share(false);
    setStep(next);
  }
  const draft = (
    <div className="draft">
      <small>{zh ? "评论草稿" : "Comment draft"}</small>
      {zh
        ? "如果换成两个旋转中心呢？"
        : "What if we use two centers of rotation?"}
    </div>
  );
  return (
    <section
      className="demo-stage"
      aria-label={zh ? "同页登录示例" : "Embedded sign-in demo"}
    >
      <div
        ref={card}
        className="demo-panel"
        onKeyDown={(e) => {
          if (e.key === "Escape" && step !== "start") {
            e.preventDefault();
            move("start");
          }
        }}
      >
        <div className="demo-brand">
          <BookOpen size={21} />
          {zh ? "Blog · 登录演示" : "Blog · Sign-in demo"}
          {(step === "choose" || step === "consent") && (
            <button
              aria-label={zh ? "取消登录" : "Cancel sign-in"}
              onClick={() => move("start")}
            >
              <X size={18} />
            </button>
          )}
        </div>
        {step === "start" && (
          <>
            <h2>{zh ? "登录后可发表评论" : "Sign in to comment"}</h2>
            {draft}
            <button className="sign" data-focus onClick={() => move("choose")}>
              <Asset name="flower-button" />
              {zh ? "使用 SEER 登录" : "Sign in with SEER"}
            </button>
            {!guide && (
              <div className="demo-links">
                <DocLink href={url(lang, "components") + "#preview"}>
                  {zh ? "调整登录组件" : "Customize sign-in"}
                </DocLink>
                <DocLink href={url(lang, "embedded")}>
                  {zh ? "同页登录指南" : "Embedded sign-in guide"}
                </DocLink>
              </div>
            )}
          </>
        )}
        {step === "denied" && (
          <>
            <h2>{zh ? "无法访问 Blog" : "Can't access Blog"}</h2>
            <small>林舟　@lin.zhou</small>
            <p>
              {zh
                ? "请切换账户，或联系应用管理员。"
                : "Switch accounts or contact the app administrator."}
            </p>
            <button className="button primary" onClick={() => move("start")}>
              {zh ? "返回登录" : "Back to sign-in"}
            </button>
          </>
        )}
        {step === "choose" && (
          <>
            <h2 tabIndex={-1} data-focus>
              {zh ? "选择账户" : "Choose an account"}
            </h2>
            <button className="demo-account" onClick={() => move("consent")}>
              <span>林</span>
              <span>
                林舟<small>@lin.zhou</small>
              </span>
              <ChevronRight size={16} />
            </button>
            <button className="button primary" onClick={() => move("consent")}>
              {zh ? "选择要分享的资料" : "Choose what to share"}
            </button>
            <small className="demo-by">
              <Asset name="flower" />
              {zh ? "SEER Authority · 示例账户" : "SEER Authority · Sample account"}
            </small>
          </>
        )}
        {step === "consent" && (
          <>
            <h2 tabIndex={-1} data-focus>
              {zh
                ? "允许 Blog 读取这些资料？"
                : "Share these details with Blog?"}
            </h2>
            <small>林舟　@lin.zhou</small>
            <div className="demo-grant">
              {zh ? "账户标识" : "Account ID"}
              <small>{zh ? "必需" : "Required"}</small>
            </div>
            <label className="demo-grant">
              {zh ? "名称和头像（可选）" : "Name and avatar (optional)"}
              <input
                role="switch"
                type="checkbox"
                checked={profile}
                onChange={(e) => share(e.target.checked)}
              />
            </label>
            <button className="button primary" onClick={() => move("done")}>
              {zh ? "允许并继续" : "Allow and continue"}
            </button>
          </>
        )}
        {step === "done" && (
          <>
            <h2 tabIndex={-1} data-focus>
              <CircleCheck size={20} />
              {zh ? "已登录" : "Signed in"}
              {profile && " · 林舟"}
            </h2>
            <p>
              {zh
                ? "草稿已恢复，评论尚未发布。"
                : "Draft restored. Your comment has not been posted."}
            </p>
            {draft}
            <button className="button" onClick={() => move("start")}>
              {zh ? "重新演示" : "Restart demo"}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
