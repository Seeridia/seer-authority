// Public copy and synthetic examples only. Methods, paths, scopes and parameters come from OpenAPI.
export const notes: Record<string, [string, string, string]> = {
  getIdentity: ["Get current identity", "查看令牌持有人、授权范围、执行方式与到期时间。", "Inspect the owner, scopes, execution mode and expiry for this token."],
  getPermissions: ["Get token permissions", "核对当前令牌的实际权限、来源限制和始终需要确认的操作。", "Check effective grants, source restrictions and actions that always need confirmation."],
  listApps: ["List applications", "返回令牌持有人可查看的应用。列表还会受令牌的应用范围限制。", "List applications visible to the owner within this token’s application scope."],
  getApp: ["Get an application", "用客户端 ID 读取应用配置和当前版本。响应不含客户端密钥。", "Use the client ID to read settings and the current version. The response omits client secrets."],
  createApp: ["Create an application", "登记应用、回调地址和登录范围。托管部署要求已批准的应用目录项。即使自动执行，凭据也要单独排队交付。", "Register an application, callbacks and sign-in scopes. Hosted deployments require an approved catalog entry. Credential delivery is queued separately even in automatic mode."],
  updateApp: ["Update an application", "仅提交需要修改的字段。使用应用当前版本并核对回调地址。", "Send only changed fields. Check callback URLs and use the current application version."],
  updateAppOrigins: ["Update embedded sign-in origins", "仅允许已登记回调地址对应的来源。提交完整的来源列表和 testVersion，使用当前策略版本。变更仍需通过回归校验。", "Only origins matching registered callback URLs are allowed. Supply the complete origin list and testVersion with the current policy version. Regression checks still apply."],
  rotateAppSecret: ["Request application secret rotation", "使用应用当前版本申请轮换。需要独立的 apps:rotate 权限和持有人本人确认。管理 API 只安排独立交付，永不返回密钥。", "Request rotation with the current application version. The separate apps:rotate grant and owner confirmation are always required. The API schedules separate delivery and never returns a secret."],
  listAppSessions: ["List application sessions", "按客户端 ID 分页查询应用会话。每项的 id 是应用会话引用，version 用于结束该会话。", "Page through sessions by client ID. Each item’s id is an application session reference. Use its version to revoke that session."],
  revokeAppSession: ["Revoke an application session", "从该应用的会话列表中读取同一项的 id 和 version。使用 id 作为 sessionId，仅结束指定应用会话。", "Take id and version from the same application session entry. Pass that id as sessionId to revoke just this session."],
  deleteApp: ["Delete a disabled application", "先停用应用，再移除策略、嵌入来源和测试中的引用。若返回 app_in_use，还要检查待交付项，以及有效或暂停令牌的应用范围。", "Disable the application and remove references from policies, embed origins and tests. If you receive app_in_use, also check pending deliveries and the application scopes of active or paused tokens."],
  listUsers: ["Find users", "按关键词、状态、角色或权限组筛选用户。", "Filter users by search term, status, role or group."],
  getUser: ["Get a user", "读取用户状态、权限组及当前版本。变更成员关系或会话时使用此版本。", "Read account status, groups and the user version required for membership and session changes."],
  updateUser: ["Update user status", "提交新的账户状态和变更原因。操作前核对受影响的用户。", "Supply the new account status and reason code after reviewing the affected user."],
  updateRole: ["Change administrator role", "授予或移除管理员角色。即使采用自动执行方式也需要人工确认。", "Grant or remove the administrator role. Human confirmation is required in every execution mode."],
  replaceGroups: ["Replace user memberships", "提交完整的目标组列表和用户版本。遗漏的组会被移除。", "Send the full desired group list and user version. Omitted memberships will be removed."],
  listGroups: ["List groups", "按关键词查找权限组，查看成员数量。", "Search groups and check member counts."],
  getGroup: ["Get a group", "按组键查询名称、版本和关联应用。", "Look up the name, version and associated applications by group key."],
  createGroup: ["Create a group", "填写稳定的组键和显示名称。", "Supply a stable group key and display name."],
  updateGroup: ["Rename a group", "用当前组版本修改显示名称。组键保持不变。", "Use the current group version to change its display name while keeping the same key."],
  listMembers: ["List group members", "分页查看组内用户，需同时拥有组和用户读取权限。", "Page through group members. You need both group and user read access."],
  addMember: ["Add a group member", "使用用户版本将指定用户加入组，保留其他组关系。", "Add a user with their current user version. Other memberships stay unchanged."],
  removeMember: ["Remove a group member", "使用用户版本移除指定的组关系，保留用户账户。", "Remove a membership using the user version. The account stays in place."],
  listSessions: ["List device sessions", "读取指定用户的设备会话和用户版本。限定应用的令牌无法访问此接口。", "Read device sessions and the user version. This endpoint does not accept application-limited tokens."],
  revokeSessions: ["Revoke all user sessions", "使用用户版本结束该用户的全部设备会话。", "Use the user version to revoke every device session for this account."],
  revokeSession: ["Revoke a device session", "从会话列表选择设备，使用用户版本结束该会话。", "Choose a device from the session list and revoke it using the user version."],
  getPolicies: ["Get policies and tests", "读取策略、规则集、应用配置和测试。策略与测试分别维护版本。", "Read the policy book, sets, application settings and tests. Policies and tests have separate versions."],
  publishPolicies: ["Publish access policies", "以当前策略版本作为 If-Match。请求体须包含完整策略与当前 testVersion，先核对规则引用和测试结果。", "Use the policy version for If-Match. Supply the entire policy book and current testVersion. Review references and test results first."],
  updateTests: ["Update policy tests", "提交完整的回归用例。expected 仅接受 allow、deny 或 verify。", "Supply the complete regression suite. Each expected value must be allow, deny or verify."],
  simulateAccess: ["Simulate access", "根据应用、用户、网络与验证状态模拟准入结果。模拟可返回 unknown，不会改变策略。", "Evaluate an app, user, network and verification scenario without changing policies. The verdict can be unknown."],
  explainAccess: ["Explain an access decision", "查看模拟结果、原因及规则匹配顺序。不会改变策略。", "Inspect the decision, reason and rule trace without changing policies."],
  listAuditEvents: ["Search audit events", "按时间、操作者、目标或操作 ID 核对活动和拒绝原因。", "Review activity and denials by time, actor, target or operation ID."],
  getSettings: ["Get platform settings", "查看平台默认验证方式和设置版本。", "Read the platform’s default verification method and settings version."],
  updateSettings: ["Change default verification", "选择一次性密码或安全密钥。始终需要人工确认，保留用户个人首选项。", "Choose a one-time password or security key. Human confirmation is required. Individual preferences are preserved."],
  getOperation: ["Get operation status", "使用发起写入的同一枚令牌查询操作。等待确认时请在控制台核对，避免无限轮询。", "Check a write with the same token that submitted it. For pending requests, review the console and avoid polling indefinitely."],
};

const scenario = { clientId: "blog", userId: "demo-user", network: "private", proof: "verified" };
const book = {
  rules: [{ id: "edit", name: "Editors", effect: "allow", include: ["group:editors"], require: [], exclude: [] }],
  sets: [],
  apps: [{ clientId: "blog", minutes: 30, fallback: false, privateNetwork: true, mfa: true, order: ["edit"], origins: ["https://blog.example.com"] }],
};
export const policies = { version: 3, book, testVersion: 2, tests: [] };
export const inputs: Record<string, object> = {
  createApp: { application: "blog", name: "Blog", redirectUris: ["https://blog.example.com/auth/callback"], scopes: ["openid"] },
  updateApp: { name: "Blog Preview" },
  updateAppOrigins: { origins: ["https://blog.example.com"], testVersion: policies.testVersion },
  updateUser: { status: "disabled", reasonCode: "security_review" },
  updateRole: { role: "authority_admin", granted: false },
  replaceGroups: { groups: ["editors"] },
  createGroup: { key: "editors", name: "Editors" },
  updateGroup: { name: "Blog editors" },
  simulateAccess: scenario,
  explainAccess: scenario,
  publishPolicies: { book, testVersion: policies.testVersion },
  updateTests: { tests: [{ id: "case-1", name: "Blog", ...scenario, expected: "allow" }] },
  updateSettings: { defaultMethod: "otp" },
};

export const app = { id: "blog", name: "Blog", enabled: true, version: 3, application: "blog" };
const user = {
  id: "demo-user", name: "River", status: "active", version: 3, groups: ["editors"],
  admin: false, mfa: true, email: null, username: "river", emailVerified: false, activeSessions: 1,
  lastLoginAt: "2027-01-01T00:00:00Z", createdAt: "2026-11-01T00:00:00Z",
};
const group = { key: "editors", name: "Editors", version: 3, members: 1,
  clients: [{ id: "editor", name: "Editor", enabled: true }] };
const identity = { id: "demo-user", name: "River", scopes: ["apps:read"], apps: ["blog"], mode: "confirm", expiresAt: null, tokenId: "demo-id" };
const decision = { version: 3, verdict: "allow", reason: "rule", trace: [{ name: "Editors", result: "allow" }] };
const page = (item: object) => ({ items: [item], nextCursor: null });
const countedPage = (item: object) => ({ ...page(item), total: 1 });

export const outputs: Record<string, object> = {
  getIdentity: identity,
  getPermissions: { ...identity, restrictions: { privateNetwork: true, networks: [], alwaysConfirm: ["users:roles", "settings:write", "apps:rotate"] } },
  listApps: page(app),
  getApp: { ...app, environment: "production", redirectUris: ["https://blog.example.com/auth/callback"],
    scopes: ["openid"], listed: false, private: true, group: null, purpose: "reader", delivery: "external" },
  listAppSessions: page({ id: "demo-session", userId: "demo-user", version: 3,
    at: "2027-01-01T09:00:00Z", until: "2027-01-01T09:30:00Z", verified: true }),
  listUsers: countedPage(user), getUser: user,
  listGroups: countedPage(group), getGroup: group, listMembers: countedPage(user),
  listSessions: { ...countedPage({ id: "demo-device", label: "Desktop", current: false,
    createdAt: "2027-01-01T00:00:00Z", expiresAt: "2027-01-02T00:00:00Z" }), version: 3 },
  getPolicies: policies,
  simulateAccess: decision, explainAccess: decision,
  listAuditEvents: { items: [], nextCursor: null, total: 0 },
  getSettings: { version: 3, defaultMethod: "otp", privateNetwork: true, allowPermanentTokens: false },
  getOperation: { operationId: "demo-operation", state: "pending", action: "client.update", target: "blog", expiresAt: "2030-01-01T00:00:00Z", result: null },
};

// Each example uses a confirmation-mode token. Creation has no prior version.
const changes: Record<string, [string, string]> = {
  createApp: ["client.create", "blog"], updateApp: ["client.update", "blog"], deleteApp: ["client.delete", "blog"],
  updateAppOrigins: ["client.origins", "blog"], rotateAppSecret: ["client.rotate", "blog"],
  revokeAppSession: ["client.signout", "demo-user"],
  createGroup: ["group.create", "editors"], updateGroup: ["group.rename", "editors"],
  updateUser: ["user.disable", "demo-user"], updateRole: ["role.revoke", "demo-user"],
  replaceGroups: ["member.update", "demo-user"], addMember: ["member.add", "demo-user"],
  removeMember: ["member.remove", "demo-user"], revokeSession: ["session.revoke", "demo-user"],
  revokeSessions: ["session.revoke", "demo-user"], updateTests: ["policy.tests", "suite"],
  publishPolicies: ["policy.publish", "v4"], updateSettings: ["verification.update", "verification"],
};
export function previewResult(id: string, version: number | null) {
  if (!changes[id]) return;
  const [action, target] = changes[id];
  return { preview: true, action, target, version, requiresConfirmation: true };
}
