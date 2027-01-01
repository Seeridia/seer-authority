import { and, count, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { ActivitySummary } from "@/lib/portal";
import type { Tx } from "../access/eligibility";
import { oauthClient } from "../db/auth-schema";
import { portalEvent } from "../db/portal-schema";
import { auditEvent as log } from "../db/schema";

// This is a personal history, never a projection of the administrator log.
// In particular, request IDs, raw reasons, actor IDs, and network metadata stay private.
const summaries = {
  login: ["登录账户", "登录 SEER Authority"],
  signout: ["退出登录", "已结束当前设备的登录会话"],
  "session.revoke-self": ["退出设备", "已结束所选设备的登录会话"],
  "session.revoke-others": ["退出其他设备", "本机仍保持登录"],
  "app.access": ["应用访问", "应用访问检查已完成"],
  "application.logout": [
    "结束应用访问",
    "已结束所选设备对该应用的访问。无法确认应用内是否已退出。",
  ],
  "session.revoke-all": ["退出所有设备", "所有设备都需要重新登录"],
  "account.register": ["创建账户", "已建立 SEER 账户"],
  "account.recovery": ["恢复账户", "已开始重新设置验证器"],
  "profile.update": ["编辑个人资料", "已更新个人资料"],
  "email.request": ["申请验证邮箱", "需要通过邮件确认新地址"],
  "email.confirm": ["验证邮箱", "已确认账户邮箱"],
  "email.cancel": ["取消邮箱变更", "账户邮箱未更改"],
  "password.reset": ["重置密码", "通过邮件重置登录密码"],
  "password.change": ["设置密码", "已更新登录密码"],
  "external.link": ["关联第三方账号", "已添加第三方登录方式"],
  "external.unlink": ["解除第三方关联", "已移除第三方登录方式"],
  "github.link": ["关联 GitHub", "已添加 GitHub 登录方式"],
  "github.unlink": ["解除 GitHub 关联", "已移除 GitHub 登录方式"],
  "passkey.add": ["添加通行密钥", "可以使用新的通行密钥登录"],
  "passkey.remove": ["移除通行密钥", "已移除一枚通行密钥"],
  "factor.activate": ["启用双重验证", "已配置验证器"],
  "factor.codes": ["更新恢复码", "原来的恢复码已失效"],
  "consent.allow": ["允许应用访问", "同意应用访问账户资料"],
  "consent.decline": ["拒绝应用访问", "未向应用授予权限"],
  "consent.withdraw": ["撤回应用授权", "应用需要重新申请授权"],
} as const;

const filter = z.strictObject({
  days: z.enum(["7", "14", "30"]).optional(),
  result: z.enum(["allowed", "denied"]).optional(),
  category: z.enum(["login", "security", "applications"]).optional(),
  method: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .optional(),
  before: z.uuid().optional(),
});
const methods = {
  email: { allowed: "使用邮箱验证码登录", denied: "邮箱验证码登录未成功" },
  google: { allowed: "使用 Google 登录", denied: "Google 登录未成功" },
  github: { allowed: "使用 GitHub 登录", denied: "GitHub 登录未成功" },
  passkey: { allowed: "使用通行密钥登录", denied: "通行密钥登录未成功" },
  password: { allowed: "使用密码登录", denied: "密码登录未成功" },
};
const kinds = Object.keys(summaries);
const applications = [
  "consent.allow",
  "consent.decline",
  "consent.withdraw",
  "application.logout",
  "app.access",
];
const categories = {
  login: ["login"],
  applications,
  security: kinds.filter(
    (k) => !applications.includes(k) && k !== "login" && k !== "profile.update",
  ),
};
export async function accountActivity(tx: Tx, owner: string, params: URLSearchParams) {
  const parsed = filter.safeParse(Object.fromEntries(params));
  if (!parsed.success || new Set(params.keys()).size !== params.size) return;
  const { days, result, method, before, category } = parsed.data;
  const time = new Date(Date.now() - Number(days ?? "30") * 86_400_000);
  const selected = and(
    or(eq(log.actor, owner), and(eq(log.action, "login"), eq(log.target, owner))),
    inArray(log.action, category ? categories[category] : kinds),
    result ? eq(log.decision, result) : inArray(log.decision, ["allowed", "denied"]),
    gte(log.at, time),
    method ? and(eq(log.action, "login"), eq(log.resource, method)) : undefined,
  );
  // Compare the native timestamp in Postgres. JS Date loses fractional microseconds.
  if (before) {
    const [cursor] = await tx
      .select({ id: log.id })
      .from(log)
      .where(and(selected, eq(log.id, before)));
    if (!cursor) return;
  }
  const rows = await tx
    .select({
      id: log.id,
      action: log.action,
      decision: log.decision,
      resource: log.resource,
      createdAt: log.at,
      app: oauthClient.name,
      device: portalEvent.device,
    })
    .from(log)
    .leftJoin(
      portalEvent,
      and(eq(portalEvent.requestId, log.requestId), eq(portalEvent.userId, owner)),
    )
    .leftJoin(
      oauthClient,
      and(inArray(log.action, applications), eq(log.target, oauthClient.clientId)),
    )
    .where(
      and(
        selected,
        before
          ? sql`(${log.at},${log.id}) < (select at,id from audit_event where id=${before})`
          : undefined,
      ),
    )
    .orderBy(desc(log.at), desc(log.id))
    .limit(21);
  const items = rows
    .slice(0, 20)
    .map(({ id, action, decision, resource, createdAt, app, device }) => {
      const [label, description] = summaries[action as keyof typeof summaries];
      const method =
        action === "login" && resource && Object.hasOwn(methods, resource)
          ? (resource as keyof typeof methods)
          : null;
      let title: string = label;
      if (action === "login") {
        title = method
          ? methods[method][decision === "denied" ? "denied" : "allowed"]
          : decision === "denied"
            ? "登录未成功"
            : label;
      }
      if (app)
        title =
          action === "app.access"
            ? `请求访问 ${app}`
            : action === "application.logout"
              ? `结束对 ${app} 的访问`
              : action === "consent.withdraw"
                ? `撤回 ${app} 的授权`
                : action === "consent.allow"
                  ? `允许 ${app} 访问`
                  : `拒绝 ${app} 访问`;
      return {
        id,
        action,
        title,
        description:
          decision === "denied" && action === "login"
            ? "如果这次尝试与你无关，请检查登录方式和在线设备。"
            : description,
        decision,
        method:
          method ??
          (action === "login" && resource && /^[a-z][a-z0-9-]{0,31}$/.test(resource)
            ? resource
            : null),
        device,
        createdAt,
      };
    });
  const page = { items, next: rows.length > 20 ? items.at(-1)?.id : null };
  // Only the full activity view requests a time window. Keep the home feed cheap.
  if (!days) return page;
  const totals = await tx
    .select({ action: log.action, total: count() })
    .from(log)
    .where(selected)
    .groupBy(log.action);
  const summary: ActivitySummary = { login: 0, applications: 0, account: 0, logout: 0 };
  for (const { action, total } of totals) {
    if (action === "login") summary.login += total;
    else if (
      action === "application.logout" ||
      action === "signout" ||
      action.startsWith("session.")
    )
      summary.logout += total;
    else if (applications.includes(action)) summary.applications += total;
    else summary.account += total;
  }
  return { ...page, summary };
}
