"use client";

import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BookOpen,
  CircleCheck,
  Clock3,
  ExternalLink,
  Fingerprint,
  LoaderCircle,
  LogOut,
  RefreshCw,
  UserRound,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import type { Method, Profile } from "./protocol";

type Phase =
  | "loading"
  | "idle"
  | "choices"
  | "starting"
  | "waiting"
  | "blocked"
  | "checking"
  | "cancelled"
  | "failed"
  | "expired";
type Attempt = {
  id?: string;
  frame?: string;
  popup: Window | null;
  timer?: number;
  confirming?: boolean;
};
type Result =
  | { status: "waiting" | "checking" | "denied" | "failed" | "expired"; method?: Method }
  | { status: "signed-in"; profile: Profile };

function closeLocal(popup: Window | null) {
  // An isolated cross-origin authentication window is controlled by its user.
  // The site revokes the attempt even if it cannot close that window.
  if (!popup || popup.closed) return;
  try {
    if (popup.location.origin === location.origin || popup.location.href === "about:blank")
      popup.close();
  } catch {
    /* Cross-origin. The completion document closes itself on return. */
  }
}

async function post<T>(path: string, data: object = {}): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok && response.status !== 410) throw new Error("Request failed");
  return response.json();
}

export function useSeer(target: string, canLeave: () => boolean = () => true) {
  const embedded = document.documentElement.hasAttribute("data-embedded");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [confirmedKey, setConfirmedKey] = useState<string>();
  const confirmed = !!profile && profile.key === confirmedKey;
  const pending = useRef<Attempt | null>(null);
  const position = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (position.current === null || ["starting", "waiting", "checking"].includes(phase)) return;
    window.scrollTo({ top: position.current, behavior: "instant" });
    position.current = null;
  }, [phase]);
  const method = useRef<Method>("seer");
  // A session lookup started before a login or logout cannot replace the newer result.
  const revision = useRef(0);

  const refresh = useCallback(
    async (next?: Phase | "unauthorized") => {
      const lookup = ++revision.current;
      if (embedded && next === "unauthorized") {
        setProfile(null);
        setPhase("loading");
      }
      try {
        const state = await post<{ profile: Profile | null; expired: boolean }>("/embed/session");
        if (lookup !== revision.current) return;
        setProfile(state.profile);
        // An article 401 can also mean another tab already switched accounts.
        if (next === "unauthorized") setPhase(embedded && state.profile ? "idle" : "expired");
        else setPhase(next ?? (state.expired ? "expired" : "idle"));
      } catch {
        if (lookup === revision.current) {
          setProfile(null);
          setPhase("failed");
        }
      }
    },
    [embedded],
  );

  const stop = useCallback((attempt: Attempt) => {
    if (pending.current === attempt) pending.current = null;
    window.clearTimeout(attempt.timer);
    closeLocal(attempt.popup);
    if (attempt.id) void post("/embed/cancel", { attempt: attempt.id }).catch(() => undefined);
  }, []);

  const poll = useCallback(
    async function check(attempt: Attempt) {
      try {
        const result = await post<Result>("/embed/finish", { attempt: attempt.id });
        if (pending.current !== attempt) return;
        if (result.status === "waiting" || result.status === "checking") {
          if (result.status === "waiting" && attempt.popup?.closed) {
            stop(attempt);
            setPhase("cancelled");
            return;
          }
          setPhase(result.status);
          attempt.timer = window.setTimeout(() => check(attempt), 700);
          return;
        }
        if (attempt.frame && result.status === "signed-in") {
          attempt.confirming = true;
          setPhase("checking");
          const state = await post<{ profile: Profile | null }>("/embed/session");
          if (pending.current !== attempt) return;
          if (state.profile?.key !== result.profile.key) throw new Error("Unconfirmed session");
        }
        pending.current = null;
        closeLocal(attempt.popup);
        if (result.status === "signed-in") {
          setProfile(result.profile);
          setConfirmedKey(result.profile.key);
          setPhase("idle");
        } else {
          if (result.method) method.current = result.method;
          await refresh(result.status === "denied" ? "cancelled" : result.status);
        }
      } catch {
        if (pending.current === attempt) {
          stop(attempt);
          if (attempt.frame) {
            setProfile(null);
            setPhase("failed");
          } else await refresh("failed");
        }
      }
    },
    [refresh, stop],
  );

  useEffect(() => {
    const completed = /^#seer-result=([\w-]{43})$/.exec(location.hash);
    if (completed) {
      history.replaceState(history.state, "", location.pathname + location.search);
      const attempt: Attempt = { id: completed[1], popup: null };
      pending.current = attempt;
      setPhase("checking");
      void poll(attempt);
      try {
        const key = `seer.scroll.${target}`;
        const y = Number(sessionStorage.getItem(key));
        sessionStorage.removeItem(key);
        if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
      } catch {
        /* Storage can be disabled. */
      }
    } else if (!pending.current) void refresh();
    function resume(event: PageTransitionEvent) {
      if (event.persisted) {
        if (pending.current) stop(pending.current);
        void refresh();
      }
    }
    window.addEventListener("pageshow", resume);
    return () => {
      window.removeEventListener("pageshow", resume);
      if (pending.current?.popup || pending.current?.frame) stop(pending.current);
      else if (pending.current) window.clearTimeout(pending.current.timer);
    };
  }, [poll, refresh, stop, target]);

  async function launch(
    choice: Method,
    mode: "popup" | "page" | "embedded" = embedded ? "embedded" : "popup",
  ) {
    if (pending.current) stop(pending.current);
    revision.current++;
    method.current = choice;
    let popup: Window | null = null;
    if (mode === "popup") {
      try {
        popup = window.open("about:blank", "_blank", "popup,width=576,height=780");
        // The center never receives an opener or any draft data.
        if (popup) popup.opener = null;
      } catch {
        closeLocal(popup);
        popup = null;
      }
    } else if (mode === "page" && !canLeave()) {
      setPhase("blocked");
      return;
    }
    if (mode === "popup" && !popup) {
      setPhase("blocked");
      return;
    }
    if (mode === "embedded") position.current = window.scrollY;
    const attempt: Attempt = { popup };
    pending.current = attempt;
    setPhase("starting");
    try {
      const data = await post<{ authorize: string; attempt: string }>("/embed/start", {
        target,
        method: choice,
        mode,
      });
      attempt.id = data.attempt;
      if (pending.current !== attempt) return stop(attempt);
      if (mode === "embedded") {
        if (
          data.authorize !== `/embed/frame?attempt=${data.attempt}` ||
          !/^[\w-]{43}$/.test(data.attempt)
        )
          throw new Error("Invalid frame");
        attempt.frame = data.authorize;
        setPhase("waiting");
        attempt.timer = window.setTimeout(() => poll(attempt), 450);
      } else if (popup) {
        if (popup.closed) {
          stop(attempt);
          setPhase("blocked");
          return;
        }
        popup.location.replace(data.authorize);
        setPhase("waiting");
        attempt.timer = window.setTimeout(() => poll(attempt), 450);
      } else {
        try {
          sessionStorage.setItem(`seer.scroll.${target}`, String(window.scrollY));
        } catch {
          /* Optional. */
        }
        location.assign(data.authorize);
      }
    } catch {
      if (pending.current === attempt) {
        stop(attempt);
        setPhase("failed");
      }
    }
  }

  async function logout() {
    const leaving = ++revision.current;
    if (pending.current) stop(pending.current);
    setPhase("loading");
    try {
      await post("/embed/logout");
      if (leaving !== revision.current) return;
      setConfirmedKey(undefined);
      setProfile(null);
      setPhase("idle");
    } catch {
      if (leaving === revision.current) setPhase("failed");
    }
  }

  function cancel(next: Phase = "cancelled") {
    // Finish may already have replaced the cookie. The previous identity
    // cannot be resumed if the site's confirmation is interrupted.
    if (pending.current?.confirming) {
      setProfile(null);
      next = "failed";
    }
    if (pending.current) stop(pending.current);
    setPhase(next);
  }
  return {
    embedded,
    frame: pending.current?.frame,
    profile,
    phase,
    confirmed,
    refresh,
    launch,
    logout,
    cancel,
    confirm: () => setConfirmedKey(profile?.key),
    canLeave,
    retry: () => launch(method.current),
    currentPage: () => launch(method.current, "page"),
    focus: () => pending.current?.popup?.focus(),
  };
}

export type Auth = ReturnType<typeof useSeer>;

export function Initial({ name }: { name: string }) {
  return (
    <span className="seer-initial" aria-hidden="true">
      {Array.from(name)[0]}
    </span>
  );
}

function Identity({ user }: { user: Profile }) {
  return (
    <div className="seer-person">
      <Initial name={user.name} />
      <div>
        <strong>{user.name}</strong>
        <span>{user.username ? `@${user.username}` : "SEER 账户"}</span>
      </div>
      <BadgeCheck aria-hidden="true" />
    </div>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="seer-message">
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

export function EmbeddedLogin({ auth }: { auth: Auth }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const expired = auth.phase === "expired";
  const active = expired || ["starting", "waiting", "checking"].includes(auth.phase);
  const close = () => auth.cancel("idle");
  useLayoutEffect(() => {
    if (!active) return;
    const current = dialog.current;
    current?.showModal();
    return () => current?.close();
  }, [active]);
  return (
    <>
      <dialog
        ref={dialog}
        className="seer-frame-dialog"
        aria-label={expired ? "登录请求已失效" : "SEER 登录"}
        onCancel={close}
        onClose={(event) => {
          if (document.activeElement === document.body)
            event.currentTarget.parentElement?.focus({ preventScroll: true });
        }}
      >
        {expired ? (
          <div className="seer-expired">
            <div className="seer-app">
              <BookOpen aria-hidden="true" />
              Blog
              <button type="button" aria-label="关闭" onClick={close}>
                <X />
              </button>
            </div>
            <Clock3 aria-hidden="true" />
            <Message title="登录请求已失效">
              请用原账户重新登录，继续编辑草稿。评论不会自动发表。
            </Message>
            <div className="seer-expired-actions">
              <Button className="blog-action" variant="outline" onClick={close}>
                返回文章
              </Button>
              <Button className="blog-action" onClick={auth.retry}>
                重新登录
              </Button>
            </div>
            <small>
              <Brand size="mark" />由 SEER Authority 验证
            </small>
          </div>
        ) : auth.frame ? (
          <iframe
            title="SEER Authority 登录"
            src={auth.frame}
            allow={`publickey-credentials-get ${document.documentElement.dataset.frameOrigin ?? "'none'"}; publickey-credentials-create 'none'`}
            sandbox="allow-scripts allow-forms allow-same-origin"
            referrerPolicy="no-referrer"
          />
        ) : (
          <p role="status">正在连接 SEER…</p>
        )}
        {!expired && (
          <button type="button" onClick={close}>
            取消本次登录
          </button>
        )}
      </dialog>
      {auth.phase === "failed" && (
        <div className="seer-message" role="alert">
          <strong>无法确认本站登录状态</strong>
          <p>请保留当前页面，稍后重新检查。</p>
          <Button variant="outline" onClick={() => auth.refresh()}>
            重新检查登录状态
          </Button>
        </div>
      )}
    </>
  );
}

export function LoginCard({
  auth,
  variant = "card",
}: {
  auth: Auth;
  variant?: "card" | "button" | "continue";
}) {
  const { profile, phase, launch, cancel, logout } = auth;
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (phase === "blocked" || phase === "failed" || phase === "cancelled" || phase === "expired")
      card.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [phase]);
  if (auth.embedded)
    return (
      <section className="seer-login" data-thin="true">
        {profile ? (
          <>
            <Identity user={profile} />
            <Button onClick={() => launch("switch")}>切换账户</Button>
            <Button variant="link" onClick={logout}>
              退出此网站
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={() => launch("seer")}>
            <Brand size="mark" />
            使用 SEER 登录
          </Button>
        )}
        <EmbeddedLogin auth={auth} />
      </section>
    );
  const more = (
    <Button variant="link" onClick={() => cancel("choices")}>
      其他方式
    </Button>
  );
  const switchAccount = (
    <Button variant="link" onClick={() => launch("switch")}>
      切换账户
    </Button>
  );
  const github = <span aria-hidden="true" className="github-mark" />;
  const signed = phase === "idle" && profile && (variant !== "continue" || auth.confirmed);
  const thin = phase === "idle" && !profile && variant === "button";
  let contents: ReactNode;
  if (phase === "loading" || phase === "starting" || phase === "checking") {
    contents = (
      <>
        <div className="seer-symbol">
          <RefreshCw />
        </div>
        <Message title={phase === "starting" ? "正在打开登录窗口" : "正在确认登录结果"}>
          {phase === "checking"
            ? "已在 SEER 确认身份与授权，正在返回网站。"
            : "请稍候，正在连接登录服务。"}
        </Message>
        <Button disabled>
          <LoaderCircle className="seer-loading" />
          正在确认
        </Button>
      </>
    );
  } else if (phase === "waiting") {
    contents = (
      <>
        <div className="seer-symbol">
          <AppWindow />
        </div>
        <Message title="在新窗口完成验证">确认授权后会自动回到这里。请保留当前页面。</Message>
        <Button onClick={auth.focus}>
          <ExternalLink />
          返回登录窗口
        </Button>
        <Button variant="link" onClick={() => cancel("blocked")}>
          窗口没有打开？
        </Button>
        <Button variant="link" className="seer-muted" onClick={() => cancel()}>
          取消本次登录
        </Button>
      </>
    );
  } else if (phase === "blocked") {
    contents = (
      <>
        <strong className="seer-blocked">
          <AppWindow />
          登录窗口没有打开？
        </strong>
        <p>
          {auth.canLeave()
            ? "可以在当前页面继续。授权完成后将回到这里。"
            : "浏览器无法保存草稿，请先复制内容，或允许本站弹出登录窗口。"}
        </p>
        <Button disabled={!auth.canLeave()} onClick={auth.currentPage}>
          <ArrowRight />
          在当前页继续
        </Button>
        <Button variant="link" onClick={() => cancel("idle")}>
          继续浏览
        </Button>
      </>
    );
  } else if (phase === "choices") {
    contents = (
      <>
        <Message title="选择登录方式">将在 SEER 中确认本次登录。</Message>
        <Button variant="outline" onClick={() => launch("passkey")}>
          <Fingerprint />
          使用通行密钥
        </Button>
        <Button variant="outline" onClick={() => launch("github")}>
          {github}使用 GitHub
        </Button>
        <Button variant="outline" onClick={() => launch("password")}>
          <UserRound />
          邮箱或用户名
        </Button>
        <Button variant="link" className="seer-muted" onClick={() => cancel("idle")}>
          <ArrowLeft />
          返回
        </Button>
      </>
    );
  } else if (phase === "expired" || phase === "failed" || phase === "cancelled") {
    const expired = phase === "expired";
    const cancelled = phase === "cancelled";
    contents = (
      <>
        <Message title={cancelled ? "登录已取消" : expired ? "登录已过期" : "无法确认登录结果"}>
          {cancelled
            ? "你仍可继续浏览。如果登录窗口还开着，可以关闭它。"
            : expired
              ? "请重新确认身份，再继续刚才的操作。"
              : "请检查网络连接，稍后再试。"}
        </Message>
        <Button onClick={auth.retry}>{expired && <ArrowUpRight />}重新登录</Button>
        {profile ? (
          <Button
            variant="link"
            onClick={() => {
              auth.confirm();
              cancel("idle");
            }}
          >
            返回当前账户
          </Button>
        ) : expired ? (
          switchAccount
        ) : (
          more
        )}
      </>
    );
  } else if (profile) {
    contents = signed ? (
      <>
        <div className="seer-signed">
          <CircleCheck />
          已使用 SEER 登录
        </div>
        <Identity user={profile} />
        {switchAccount}
        <Button variant="link" className="seer-muted" onClick={logout}>
          <LogOut />
          退出此网站
        </Button>
      </>
    ) : (
      <>
        <Identity user={profile} />
        <Button onClick={auth.confirm}>以此账户继续</Button>
        <Button variant="link" onClick={() => launch("switch")}>
          使用其他账户
        </Button>
      </>
    );
  } else if (thin) {
    contents = (
      <Button variant="outline" onClick={() => launch("seer")}>
        <Brand size="mark" />
        使用 SEER 登录
      </Button>
    );
  } else {
    contents = (
      <>
        <Message title="登录后继续">使用 SEER 账户登录，无需单独注册。</Message>
        <Button onClick={() => launch("seer")}>
          <ArrowUpRight />
          使用 SEER 登录
        </Button>
        <Button variant="outline" onClick={() => launch("github")}>
          {github}使用 GitHub 继续
        </Button>
        <Button variant="link" onClick={() => cancel("choices")}>
          更多登录方式
        </Button>
      </>
    );
  }
  return (
    <section
      ref={card}
      className="seer-login"
      data-thin={thin}
      data-phase={phase}
      aria-label="SEER 登录"
      aria-live="polite"
    >
      {!thin && !signed && phase !== "blocked" && <Brand size="compact" />}
      {contents}
    </section>
  );
}
