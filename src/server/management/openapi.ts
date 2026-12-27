import { z } from "zod";
import { allScopes } from "../../lib/management";
import { bookSchema, testSchema } from "../../lib/policy";
import { createClient, updateClient } from "../admin/catalog";
import { type Route, routes } from "./routes";

type Schema = Record<string, unknown>;
const string = { type: "string" };
const id = { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$" };
const version = { type: "integer", minimum: 1 };
const bool = { type: "boolean" };
const time = { type: "string", format: "date-time" };
const choice = (...values: string[]) => ({ type: "string", enum: values });
const array = (items: Schema) => ({ type: "array", items });
const object = (properties: Schema, required = Object.keys(properties), exact = true): Schema => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  ...(exact ? { additionalProperties: false } : {}),
});
const nullable = (schema: Schema) => ({ ...schema, type: [schema.type, "null"] });
function from(schema: z.ZodType) {
  const out = z.toJSONSchema(schema, { io: "input" });
  delete out.$schema;
  return out;
}
const group = { type: "string", pattern: "^[a-z][a-z0-9-]{1,62}$" };
const name = { type: "string", minLength: 1, maxLength: 64 };
const status = choice("active", "disabled");
const method = choice("otp", "securityKey");
const proof = choice("verified", "missing", "unknown");
const network = choice("private", "public", "unknown");
const simulation = object({ clientId: id, userId: id, network, proof });
const book = from(bookSchema);
const tests = {
  ...array(from(testSchema.extend({ expected: z.enum(["allow", "deny", "verify"]) }))),
  maxItems: 200,
};
const requests: Record<string, Schema> = {
  createApp: from(createClient),
  updateAppOrigins: object({
    origins: {
      ...array({ ...string, format: "uri", maxLength: 512 }),
      maxItems: 8,
      uniqueItems: true,
    },
    testVersion: version,
  }),
  updateApp: { ...from(updateClient), minProperties: 1 },
  createGroup: object({ key: group, name }),
  updateGroup: object({ name }),
  updateUser: object({
    status,
    reasonCode: choice("restored", "access_removed", "security_review"),
  }),
  updateRole: object({ role: choice("authority_admin"), granted: bool }),
  replaceGroups: object({ groups: { ...array(group), maxItems: 100, uniqueItems: true } }),
  publishPolicies: object({ book, testVersion: version }),
  updateTests: object({ tests }),
  simulateAccess: simulation,
  explainAccess: simulation,
  updateSettings: object({ defaultMethod: method }),
};
const count = { type: "integer", minimum: 0 };
const person = object({
  id,
  name: string,
  status,
  version,
  groups: array(group),
  admin: bool,
  mfa: bool,
  email: nullable(string),
  username: nullable(string),
  emailVerified: bool,
  activeSessions: count,
  lastLoginAt: nullable(time),
  createdAt: time,
});
const baseIdentity = {
  id,
  name: string,
  scopes: array(choice(...allScopes)),
  apps: nullable(array(id)),
  mode: choice("confirm", "automatic"),
  tokenId: id,
  expiresAt: nullable(time),
};
const restrictions = object({
  privateNetwork: bool,
  networks: array(string),
  alwaysConfirm: array(choice(...allScopes)),
});
const appSummary = {
  id,
  name: nullable(string),
  enabled: bool,
  version,
  application: nullable(string),
};
const appFields = {
  ...appSummary,
  environment: string,
  redirectUris: array(string),
  scopes: nullable(array(string)),
  listed: bool,
  group: nullable(string),
  private: bool,
  purpose: choice("reader", "admin"),
  delivery: choice("external", "pending", "ready"),
};
const groupInfo = object({
  key: group,
  name: string,
  version,
  members: count,
  clients: array(object({ id, name: nullable(string), enabled: bool })),
});
const decision = object({
  version,
  verdict: choice("allow", "deny", "verify", "unknown"),
  reason: string,
  trace: array(object({ name: string, result: string })),
});
const auditDecision = choice("allowed", "denied", "pending", "failed");
const event = object({
  id,
  at: time,
  action: string,
  decision: auditDecision,
  reason: string,
  tokenId: nullable(id),
  source: nullable(string),
  requestId: string,
  actor: nullable(string),
  actorName: nullable(string),
  target: nullable(string),
  targetName: nullable(string),
  resource: nullable(string),
  resourceName: nullable(string),
  operationId: nullable(string),
});
const list = (items: Schema, meta: Schema = {}) =>
  object({ items: array(items), nextCursor: nullable(id), ...meta });
const responseBodies: Record<string, Schema> = {
  getIdentity: object(baseIdentity),
  getPermissions: object({ ...baseIdentity, restrictions }),
  listApps: list(object(appSummary)),
  listAppSessions: list(object({ id, userId: id, version, at: time, until: time, verified: bool })),
  getApp: object(appFields),
  listUsers: list(person, { total: count }),
  getUser: person,
  listGroups: list(groupInfo, { total: count }),
  getGroup: groupInfo,
  listMembers: list(person, { total: count }),
  listSessions: list(
    object({ id, label: string, current: bool, createdAt: time, expiresAt: time }),
    { total: count, version },
  ),
  getPolicies: object({ version, book, testVersion: version, tests }),
  simulateAccess: decision,
  explainAccess: decision,
  getSettings: object({
    version,
    defaultMethod: method,
    privateNetwork: bool,
    allowPermanentTokens: bool,
  }),
  listAuditEvents: list(event, { total: count }),
  getOperation: object({
    operationId: id,
    state: choice("pending", "denied", "done", "expired"),
    action: string,
    target: string,
    expiresAt: time,
    result: { type: ["object", "null"] },
  }),
};
const params: Record<string, Schema> = {
  listApps: { q: { ...string, maxLength: 80 } },
  listGroups: { q: { ...string, maxLength: 80 } },
  listUsers: {
    q: { ...string, maxLength: 80 },
    status,
    role: choice("authority_admin", "member"),
    group,
    mfa: choice("enabled", "disabled"),
    sessions: choice("active", "none"),
    since: time,
  },
  listAuditEvents: {
    q: { ...string, maxLength: 80 },
    actor: id,
    target: id,
    operationId: id,
    action: { ...string, pattern: "^[a-z.-]{1,64}$" },
    decision: auditDecision,
    since: time,
    until: time,
  },
};
function parameter(name: string, location: string, required: boolean, schema: Schema) {
  return { name, in: location, required, schema };
}
const json = (schema: Schema) => ({ "application/json": { schema } });
const response = (description: string, schema: Schema) => ({ description, content: json(schema) });
const errors: Record<string, string> = {
  "400": "请求格式或参数不正确。",
  "401": "令牌无效、已过期或持有人失去管理员资格。",
  "403": "权限、应用范围或来源不允许。",
  "404": "找不到资源或未接入私网。",
  "409": "资源状态或幂等键冲突。",
  "412": "版本不匹配，请重新读取配置。",
  "429": "请求频率过高，请稍后重试。",
  "503": "服务暂时不可用。",
};
const delivery = choice("pending");
const logout = choice("unconfirmed");
const receipt = (fields: Schema = {}) => object({ requestId: string, operationId: id, ...fields });
const deviceChanged = receipt({ version, applicationLogout: logout });
const policyChanged = receipt({ version, affected: count });
const updatedGroup = receipt({ key: group, version });
const completions: Record<string, Schema> = {
  createApp: receipt({ clientId: id, version, enabled: { const: false }, delivery }),
  updateApp: receipt({ version, enabled: bool }),
  updateAppOrigins: policyChanged,
  rotateAppSecret: receipt({ clientId: id, version, delivery }),
  revokeAppSession: receipt(),
  deleteApp: receipt({ id, deleted: { const: true } }),
  updateUser: {
    oneOf: [
      receipt({ version, status: choice("active") }),
      receipt({ version, status: choice("disabled"), applicationLogout: logout }),
    ],
  },
  updateRole: receipt({ version }),
  replaceGroups: receipt({ version, groups: array(group) }),
  createGroup: updatedGroup,
  updateGroup: updatedGroup,
  addMember: receipt(),
  removeMember: receipt(),
  revokeSessions: deviceChanged,
  revokeSession: deviceChanged,
  publishPolicies: policyChanged,
  updateTests: receipt({ version }),
  updateSettings: receipt({ version, defaultMethod: method }),
};
const asynchronous = new Set(["revokeSession", "revokeSessions", "rotateAppSecret"]);

const preview = object({
  preview: { const: true },
  action: string,
  target: string,
  version: nullable(version),
  requiresConfirmation: bool,
});
const accepted = object({
  state: choice("pending"),
  operationId: id,
  requestId: string,
  expiresAt: time,
});
const failure = object({ code: string, requestId: string, retryable: bool }, undefined, false);
function operation(route: Route) {
  const parameters = [...route.path.matchAll(/\{(\w+)\}/g)].map((m) =>
    parameter(m[1] ?? "id", "path", true, m[1] === "key" ? group : id),
  );
  if (route.list)
    parameters.push(
      parameter("limit", "query", false, {
        type: "integer",
        minimum: 1,
        maximum: 100,
        default: 25,
      }),
      parameter("cursor", "query", false, id),
    );
  for (const [key, schema] of Object.entries(params[route.id] ?? {}))
    parameters.push(parameter(key, "query", false, schema as Schema));
  if (route.write) {
    parameters.push(
      parameter("Idempotency-Key", "header", true, {
        ...string,
        pattern: "^[A-Za-z0-9_-]{16,128}$",
      }),
    );
    if (!route.create)
      parameters.push(
        parameter("If-Match", "header", true, { ...string, pattern: '^"[1-9][0-9]{0,8}"$' }),
      );
    parameters.push(parameter("preview", "query", false, choice("true")));
  }
  const responses: Record<string, unknown> = {};
  if (route.write) {
    const success = completions[route.id];
    if (!success) throw new Error("Missing management write response: " + route.id);
    const asyncResult = asynchronous.has(route.id);
    responses["200"] =
      route.create || asyncResult
        ? response("变更预览。", preview)
        : response("变更预览或已执行的操作。", { oneOf: [preview, success] });
    if (route.create) responses["201"] = response("资源已创建。", success);
    responses["202"] = asyncResult
      ? response(
          "等待持有人确认，或已提交异步操作。请按 state、delivery 或 applicationLogout 判断。",
          { oneOf: [accepted, success] },
        )
      : response("等待令牌持有人确认。", accepted);
  } else {
    const schema = responseBodies[route.id];
    if (!schema) throw new Error("Missing management read response: " + route.id);
    responses["200"] = response("请求成功。", schema);
  }
  for (const [code, text] of Object.entries(errors)) {
    if (!route.write && (code === "409" || code === "412")) continue;
    responses[code] = response(text, failure);
  }
  const payload = requests[route.id];
  return {
    operationId: route.id,
    summary: route.summary,
    tags: [route.path.split("/")[0]],
    "x-scopes": route.scopes,
    parameters,
    ...(payload ? { requestBody: { required: true, content: json(payload) } } : {}),
    responses,
  };
}
export function openApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const item = paths["/" + route.path] ?? {};
    paths["/" + route.path] = item;
    item[route.method.toLowerCase()] = operation(route);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "SEER Authority Management API",
      version: "1.0.0",
      description:
        "Use a personal access token over the private management ingress. Treat 202 pending responses as requests for human confirmation. Reuse the same idempotency key only for the same write.",
    },
    servers: [{ url: "/api/management/v1" }],
    security: [{ personalToken: [] }],
    components: {
      securitySchemes: {
        personalToken: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "SEER personal access token",
        },
      },
    },
    paths,
  };
}
