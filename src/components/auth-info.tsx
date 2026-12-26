"use client";
import { CircleHelp } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const topics = {
  terms: {
    title: "使用条款",
    intro: "SEER Authority 用于创建账户、登录和管理已连接的应用。",
    entries: [
      ["保护登录方式", "仅使用自己的账户。请妥善保管密码、通行密钥和恢复码，不要转发验证邮件。"],
      [
        "连接应用",
        "确认应用名称、域名和所需权限后再继续。你可以拒绝请求，或在个人中心的「应用」里撤回授权。",
      ],
      [
        "离开共用设备",
        "用完后分别退出接入网站和 SEER 账户。如果发现异常，请先在「设备」中结束陌生会话。",
      ],
    ],
  },
  privacy: {
    title: "隐私说明",
    intro: "登录时，SEER Authority 会核对你选择的登录方式，并记录登录结果和会话信息。",
    entries: [
      [
        "账户资料",
        "使用 GitHub 创建账户时，我们会保存 GitHub 账户标识和你选择的用户名。邮箱和密码可以之后再添加。",
      ],
      [
        "应用可见的信息",
        "授权页面会列出应用申请的资料。应用不会收到你的 SEER 密码、验证器动态码或恢复码。",
      ],
      [
        "管理授权",
        "你可以在个人中心查看账户活动、退出设备或撤回授权。已由应用保存的内容需在相应应用内管理。",
      ],
    ],
  },
  help: {
    title: "登录帮助",
    intro: "不确定该选哪种登录方式时，可以从上次用过的方式开始。",
    entries: [
      [
        "第一次用 GitHub 登录",
        "完成 GitHub 授权后，选择用户名即可创建账户。已经有账户时，请先登录原账户，再确认关联。",
      ],
      ["没有密码", "使用已关联的 GitHub 或通行密钥登录，在「登录与安全」里添加其他登录方式。"],
      ["没有收到邮件", "请确认邮箱地址，检查垃圾邮件，并打开最新一封邮件中的链接。"],
      ["无法使用验证器", "如果保存了恢复码，可以用它恢复账户并设置新的验证器。"],
    ],
  },
};
export function AccountInfo({ topic }: { topic: keyof typeof topics }) {
  const item = topics[topic];
  return (
    <Dialog>
      <DialogTrigger className="auth-info" type="button">
        {topic === "help" && <CircleHelp size={16} aria-hidden="true" />}
        {item.title}
      </DialogTrigger>
      <DialogContent>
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
        {topic === "help" && (
          <a className="auth-link" href="/recover">
            使用恢复码
          </a>
        )}
      </DialogContent>
    </Dialog>
  );
}
