"use client";
import { ChevronRight, CircleHelp, KeyRound, Mail, Menu, ShieldCheck } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ThemeToggle } from "./brand";

const topics = {
  terms: {
    title: "使用条款",
    intro: "注册、使用与停用",
    entries: [
      ["账户", "请妥善保管登录凭据。发现账户被他人使用时，请退出其他设备并更新登录方式。"],
      ["应用访问", "每个应用单独设置访问规则。注册账户不会自动开通管理权限。"],
      ["停用", "停用账户后无法再用它登录。已提交给应用的内容由应用管理。"],
    ],
  },
  privacy: {
    title: "隐私说明",
    intro: "账户、访问记录与共享资料",
    entries: [
      ["登录资料", "SEER 保存账户标识和你添加的登录方式。"],
      ["共享范围", "登录应用前可查看它请求的资料。你可以在个人中心撤回授权。"],
      ["访问记录", "记录登录时间、应用和结果，用于排查异常。不会记录密码和验证码。"],
    ],
  },
};
export function AccountInfo({ topic }: { topic: keyof typeof topics }) {
  const item = topics[topic];
  return (
    <Dialog>
      <DialogTrigger className="auth-info" type="button">
        {item.title}
      </DialogTrigger>
      <DialogContent className="auth-dialog">
        <DialogHeader>
          <DialogTitle>{item.title}</DialogTitle>
          <DialogDescription>{item.intro}</DialogDescription>
        </DialogHeader>
        <dl className="auth-info-list">
          {item.entries.map(([title, body]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
        <DialogClose className="auth-link">返回</DialogClose>
      </DialogContent>
    </Dialog>
  );
}

export function RegistrationTerms() {
  return (
    <p className="auth-terms">
      创建账户即表示你同意
      <AccountInfo topic="terms" />
      ，并已阅读
      <AccountInfo topic="privacy" />。
    </p>
  );
}

function HelpLink({
  icon,
  title,
  detail,
  href,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  href: string;
}) {
  return (
    <a href={href} className="auth-help-row">
      <span className="grant-tile">{icon}</span>
      <span className="account-row-content">
        {title}
        <small>{detail}</small>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </a>
  );
}

export function LoginHelp({ mail, github }: { mail: boolean; github: boolean }) {
  const [recovery, setRecovery] = useState(false);
  const path = usePathname();
  const query = useSearchParams();
  const flow = query.get("flow");
  const ticket = query.get("ticket");
  const suffix =
    flow && /^[\w-]{24}$/.test(flow) && ["/sign-in", "/sign-up", "/forgot-password"].includes(path)
      ? `?flow=${flow}`
      : "";
  const recover =
    path === "/challenge" && flow && /^[\w-]{24}$/.test(flow)
      ? `/recover?flow=${flow}`
      : path === "/sign-in/factor" && ticket && /^[\w-]{24}$/.test(ticket)
        ? `/recover?ticket=${ticket}`
        : "/recover";
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) setRecovery(false);
      }}
    >
      <DialogTrigger type="button" className="auth-info auth-help" aria-label="帮助">
        <span className="auth-desktop">
          帮助
          <CircleHelp size={15} aria-hidden="true" />
        </span>
        <Menu className="auth-mobile" size={18} aria-hidden="true" />
      </DialogTrigger>
      <DialogContent className="auth-dialog">
        <DialogHeader>
          <DialogTitle>{recovery ? "无法使用原来的登录方式？" : "登录遇到问题？"}</DialogTitle>
          <DialogDescription>请选择你还能使用的验证方式。</DialogDescription>
        </DialogHeader>
        <div className="auth-help-list">
          {mail && recovery && (
            <HelpLink
              href={`/sign-in${suffix}${suffix ? "&" : "?"}mode=email`}
              icon={<Mail size={18} />}
              title="邮箱已验证"
              detail="用已验证的邮箱接收登录验证码。"
            />
          )}
          {github && (
            <HelpLink
              href={`/sign-in${suffix}`}
              icon={<span className="github-mark" aria-hidden="true" />}
              title={recovery ? "使用过 GitHub" : "只用过 GitHub"}
              detail="在登录页选择 GitHub，用原来的账户登录。"
            />
          )}
          {mail && !recovery && (
            <HelpLink
              href={`/forgot-password${suffix}`}
              icon={<Mail size={18} />}
              title="忘记密码"
              detail="用已验证的邮箱接收密码重置链接。"
            />
          )}
          <HelpLink
            href={recover}
            icon={recovery ? <KeyRound size={18} /> : <ShieldCheck size={18} />}
            title={recovery ? "曾保存恢复码" : "无法使用验证器"}
            detail="用当前密码和一枚未使用的恢复码重新绑定验证器。"
          />
        </div>
        {!recovery && (
          <button type="button" className="auth-link" onClick={() => setRecovery(true)}>
            无法使用原来的登录方式？
          </button>
        )}
        <div className="auth-mobile auth-utility">
          <AccountInfo topic="terms" />
          <AccountInfo topic="privacy" />
          <ThemeToggle />
        </div>
        <DialogClose className="auth-link">返回登录</DialogClose>
      </DialogContent>
    </Dialog>
  );
}
