import { DocLink } from "./preferences";
import { Fragment, type ReactNode } from "react";
import { type Lang, previewVersion, url } from "@/lib/navigation";
import { apiBase, clientsFor, fieldsOf, fieldType, operationMeta, operations, variantsOf, type Endpoint, type Field, type Schema } from "@/lib/management";
import { app, inputs, outputs, policies, previewResult } from "@/lib/management-copy";
import { Code } from "./code";
import { curlRequest } from "./management-examples";

const errors: Record<string, [string, string, string, string]> = {
  400: ["参数无效", "检查输入和分页数量，必要时从第一页读取。", "Invalid input", "Check the input and page size or restart from the first page."],
  401: ["令牌无效", "确认令牌仍然有效。", "Invalid token", "Check expiry, suspension and revocation."],
  403: ["无操作权限", "核对操作权限、应用范围和来源限制。", "Access denied", "Check scopes, application access and source restrictions."],
  404: ["找不到资源", "核对私网入口和资源标识。", "Not found", "Check the private origin and resource ID."],
  409: ["操作冲突", "核对资源状态、幂等键和已提交的操作。", "Conflict", "Review the current state, idempotency key and earlier submission."],
  412: ["版本已变更", "重新读取版本并核对变更。", "Version mismatch", "Read the version again and review the change."],
  429: ["请求过于频繁", "稍后重试。如有 Retry-After，请按提示等待。", "Rate limited", "Wait before retrying. Follow Retry-After if present."],
  503: ["服务暂不可用", "稍后重试。写入前先核对操作结果。", "Service unavailable", "Try later. Check the outcome before retrying a write."],
};

const help: Record<string, [string, string]> = {
  cursor: ["传入上一页的 nextCursor。首次请求无需填写。", "Use nextCursor from the previous page. Omit on the first request."],
  q: ["按关键词筛选结果。", "Filter results by keyword."],
  id: ["目标资源标识。", "Resource identifier."],
  key: ["权限组的唯一键。", "Group key."],
  userId: ["用户 ID。", "User ID."],
  deviceId: ["设备会话 ID。", "Device session ID."],
  sessionId: ["应用会话列表中目标项的 id。", "The id of the selected application session."],
  clientId: ["应用的客户端 ID。", "Application client ID."],
  "If-Match": ["使用带双引号的当前版本。", "Quote the current version."],
  "Idempotency-Key": ["每次逻辑写入使用一个唯一键，推荐 UUID。", "Use one unique key per logical write, preferably a UUID."],
  preview: ["只校验和预览。可选值", "Validate and preview only. Allowed value"],
  group: ["权限组键。", "Group key."],
  status: ["账户状态。", "Account status."],
  role: ["用户角色。", "User role."],
  mfa: ["双重验证状态。", "Two-factor verification status."],
  sessions: ["活跃会话筛选。", "Filter by active sessions."],
  reasonCode: ["状态变更原因。", "Reason for the status change."],
  network: ["模拟来源网络。", "Simulated network."],
  proof: ["本次验证状态。", "Verification state for this attempt."],
  defaultMethod: ["平台默认验证方式。", "Platform verification default."],
  decision: ["按操作结果筛选。", "Filter by outcome."],
  actor: ["操作者 ID。", "Actor ID."],
  target: ["目标 ID。", "Target ID."],
  action: ["操作名称。", "Action name."],
  operationId: ["提交时返回的操作 ID。", "Operation ID returned on submission."],
  since: ["开始时间，使用 ISO 8601。", "ISO 8601 start time."],
  until: ["结束时间，使用 ISO 8601。", "ISO 8601 end time."],
  name: ["显示名称。", "Display name."],
  application: ["应用标识。", "Application key."],
  redirectUris: ["完整的回调地址列表。", "Complete callback URLs."],
  origins: ["完整来源列表，含协议和主机，省略路径。", "Complete list of origins with scheme and host, without paths."],
  scopes: ["应用申请的 OIDC 范围。", "OIDC scopes for the application."],
  policy: ["自托管可配置应用用途、权限组、私网和展示设置。reader 的 group 为 null。", "Self-hosted only. Set app purpose, group, private access and visibility. For reader, group is null."],
  enabled: ["应用是否启用。", "Whether the application is enabled."],
  environment: ["部署环境，仅自托管可用。", "Deployment environment. Self-hosted only."],
  granted: ["是否授予管理员角色。", "Whether to grant the administrator role."],
  groups: ["完整的目标权限组键列表。", "Complete list of desired group keys."],
  book: ["完整策略，含 rules、sets 和 apps。", "Complete policy book with rules, sets and apps."],
  tests: ["完整的策略测试用例列表。", "Complete set of policy test cases."],
  testVersion: ["当前策略测试版本。", "Current policy test version."],
};

function Section({ id, children }: { id: string; children: string }) {
  return <h2 id={id}><a href={"#" + id}>{children}</a></h2>;
}

function Table({ headings, children, variant = "" }: { headings: string[]; children: ReactNode; variant?: string }) {
  return <div tabIndex={0} role="region" aria-label={headings.join(" · ")} className={"table-wrap " + variant}>
    <table>
      <thead><tr>{headings.map(text => <th key={text} scope="col">{text}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

function scopeText(lang: Lang, operation: Endpoint) {
  return operation.scopes.join(" + ") || (lang === "zh" ? "当前令牌" : "Current token");
}

export function OperationDirectory({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  return <Table variant="directory" headings={zh ? ["接口", "请求", "所需权限"] : ["Endpoint", "Request", "Required scopes"]}>
    {Array.from(operations.values(), op => <tr key={op.id}>
      <td><DocLink href={url(lang, op.slug)}>{operationMeta(lang, op).title}</DocLink></td>
      <td><code>{op.method} {op.path}</code></td>
      <td><code>{scopeText(lang, op)}</code></td>
    </tr>)}
  </Table>;
}

function examplePath({ path, parameters }: Endpoint) {
  const ids: Record<string, string> = { apps: "blog", users: "demo-user", operations: "demo-operation" };
  const values: Record<string, string> = {
    id: ids[path.split("/")[1]], userId: "demo-user", key: "editors", deviceId: "demo-device", sessionId: "demo-session",
  };
  let example = path.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? "demo-id");
  if (parameters.some(p => p.name === "limit")) example += "?limit=10";
  if (parameters.some(p => p.name === "preview")) example += "?preview=true";
  return example;
}

function request(op: Endpoint, version: number | null) {
  const flags: string[] = [];
  if (op.method !== "GET") flags.push("-X " + op.method);
  if (op.write) flags.push(`-H "Idempotency-Key: $(node -p 'crypto.randomUUID()')"`);
  if (version !== null) flags.push(`-H 'If-Match: "${version}"'`);
  if (op.body) {
    flags.push("-H 'Content-Type: application/json'");
    flags.push(inputs[op.id] && op.id !== "publishPolicies" ? `--data '${JSON.stringify(inputs[op.id])}'` : "--data-binary @request.json");
  }
  return curlRequest(examplePath(op), flags);
}

function constraints(schema: Schema, zh: boolean) {
  const allowed = schema.enum ?? (schema.items && schema.items.enum);
  const limits: string[] = [];
  if (allowed) limits.push(allowed.join(" / "));
  if (schema.minLength && schema.maxLength) limits.push(zh ? `${schema.minLength} 至 ${schema.maxLength} 个字符` : `${schema.minLength}–${schema.maxLength} characters`);
  else if (schema.maxLength) limits.push(zh ? `最多 ${schema.maxLength} 个字符` : `Up to ${schema.maxLength} characters`);
  if (schema.maxItems === 1 && schema.minItems === 1) limits.push(zh ? "仅限 1 项" : "Exactly one item");
  else if (schema.maxItems) limits.push(zh ? `${schema.minItems ?? 0} 至 ${schema.maxItems} 项` : `${schema.minItems ?? 0}–${schema.maxItems} items`);
  if (schema.uniqueItems) limits.push(zh ? "不可重复" : "Unique items");
  if (schema.minimum !== undefined) limits.push("≥ " + schema.minimum);
  if (schema.maximum !== undefined) limits.push("≤ " + schema.maximum);
  if (schema.format) limits.push(schema.format);
  return limits.join(" · ");
}

function FieldTable({ lang, fields, operation }: {
  lang: Lang; fields: Field[]; operation: Endpoint;
}) {
  const zh = lang === "zh";
  return <Table variant="reference-table" headings={zh ? ["参数", "类型", "说明"] : ["Parameter", "Type", "Description"]}>
    {fields.map(({ name, required, schema }) => {
      let text = help[name]?.[zh ? 0 : 1];
      if (name === "limit") text = zh ? `每页 ${schema.minimum} 到 ${schema.maximum} 项，默认 ${schema.default} 项。`
        : `${schema.minimum} to ${schema.maximum} items per page. Default ${schema.default}.`;
      if (name === "id" && operation.path.startsWith("/apps/")) text = zh ? "应用的客户端 ID。" : "Application client ID.";
      if (name === "id" && operation.path.startsWith("/users/")) text = help.userId[zh ? 0 : 1];
      if (name === "id" && operation.id === "getOperation") text = help.operationId[zh ? 0 : 1];
      return <tr key={name}>
        <td><code>{name}</code></td><td>{fieldType(schema)}</td>
        <td>{required && <strong>{zh ? "必填 " : "Required "}</strong>}
          {text} {name !== "limit" && constraints(schema, zh)}
          {schema.pattern && name !== "cursor" && <code>{schema.pattern}</code>}
        </td>
      </tr>;
    })}
  </Table>;
}

function SchemaDetails({ lang, schema, label }: { lang: Lang; schema: Schema; label: string }) {
  const zh = lang === "zh";
  const variants = variantsOf(schema);
  return <details className="schema-details">
    <summary>{label}</summary>
    {variants.map((variant, i) => <Fragment key={i}>
      {variants.length > 1 && <strong>{variant.properties?.preview ? (zh ? "预览" : "Preview") :
        variant.properties?.state ? (zh ? "等待本人确认" : "Awaiting owner approval") :
        variant.properties?.delivery ? (zh ? "等待凭据交付" : "Credential delivery queued") :
        variant.properties?.applicationLogout ? (zh ? "应用退出未确认" : "Application logout unconfirmed") :
        (zh ? "执行结果" : "Execution result")}</strong>}
      <dl>
      {fieldsOf(variant).map(({ name, required, schema: field }) => <div key={name}>
        <dt><code>{name}</code></dt>
        <dd>{fieldType(field)} · {required ? zh ? "必填" : "required" : zh ? "可选" : "optional"}
          {constraints(field, zh) && " · " + constraints(field, zh)}
          {field.pattern && <> · <code>{field.pattern}</code></>}
        </dd>
      </div>)}
      </dl>
    </Fragment>)}
  </details>;
}

export function ManagementReference({ lang, operation: op }: { lang: Lang; operation: Endpoint }) {
  const zh = lang === "zh";
  const directory = url(lang, "management/permissions");
  const parameters = [
    ["path", zh ? "路径参数" : "Path parameters"],
    ["header", zh ? "请求头" : "Headers"],
    ["query", zh ? "查询参数" : "Query parameters"],
  ];
  const body = op.body;
  const list = op.id === "listApps";
  const clients = clientsFor(op.id);
  const version = op.id === "updateTests" ? policies.testVersion
    : op.parameters.some(p => p.name === "If-Match") ? 3 : null;
  const response = op.write ? previewResult(op.id, version) : outputs[op.id];
  return <>
    <div className="method-line">
      <span className="verb" data-method={op.method}>{op.method}</span>
      <code>{apiBase + op.path}</code>
      <DocLink href={directory + "#scopes"}>{scopeText(lang, op)}</DocLink>
    </div>
    <div className="api-panes">
    <div className="api-fields">
    {parameters.map(([kind, title]) => {
      const fields = op.parameters.filter(p => p.in === kind);
      return fields.length > 0 && <Fragment key={kind}>
        <Section id={kind}>{title}</Section>
        <FieldTable fields={fields} lang={lang} operation={op}/>
      </Fragment>;
    })}
    {body?.properties && <>
      <Section id="body">{zh ? "请求体" : "Request body"}</Section>
      {op.id === "createApp" && <p>{zh ?
        "下表为自托管契约。托管版只接受预先批准的 application、回调地址（1 至 8 个）和 scopes。创建时必须提供 scopes，提交 environment 或 policy 会被拒绝。自托管可配置这两个字段。" :
        "The table shows the self-hosted schema. Hosted deployments accept only pre-approved application identifiers, callback URLs (1 to 8) and scopes. Creation requires scopes and rejects environment and policy. Self-hosted deployments support both fields."}</p>}
      {op.id === "updateApp" && <p>{zh ?
        "下表为自托管契约。托管版仅允许已批准的回调地址（1 至 8 个）与 scopes，不支持更新 policy。自托管可更新 policy。" :
        "The table shows the self-hosted schema. Hosted deployments accept only approved callback URLs (1 to 8) and scopes. Only self-hosted deployments support policy updates."}</p>}
      {body.minProperties && <p>{zh ? "至少提交一个需要修改的字段。" : "Supply at least one changed field."}</p>}
      <FieldTable lang={lang} operation={op} fields={fieldsOf(body).filter(field => !field.name.includes("."))}/>
      <SchemaDetails lang={lang} label={zh ? "JSON 字段与约束" : "JSON fields and constraints"} schema={body}/>
    </>}
    <Section id="errors">{zh ? "错误处理" : "Error handling"}</Section>
    <Table variant="reference-table error-table" headings={zh ? ["状态码", "原因", "下一步"] : ["Status", "Reason", "Next step"]}>
      {Object.keys(op.responses).filter(status => errors[status]).map(status => {
        const [reason, next, reasonEn, nextEn] = errors[status];
        return <tr key={status}><td><code>{status}</code></td><td>{zh ? reason : reasonEn}</td>
          <td>{status === "403" && list ? zh ? "检查 apps:read 和来源限制。" : "Check apps:read and source restrictions." : zh ? next : nextEn}</td></tr>;
      })}
    </Table>
    {op.responses["400"] && <SchemaDetails lang={lang} label={zh ? "错误响应字段" : "Error response fields"} schema={op.responses["400"]}/>}
    </div>
    <div className="api-examples">
    <Section id="request">{zh ? "请求" : "Request"}</Section>
    {op.write && <p>{zh ? "示例只预览变更，使用 Node.js 生成幂等键。请先核对目标、版本和输入。" :
      "The example previews the change and uses Node.js to generate an idempotency key. Review the target, version and input first."}{" "}
      <DocLink href={directory + "#confirm"}>{zh ? "写入与确认" : "Writes and confirmation"}</DocLink>
    </p>}
    {op.id === "updateTests" && <p>
      <DocLink href={url(lang, "management/api/getPolicies")}>{zh ? "读取策略和测试" : "Read the policies and tests"}</DocLink>
      {zh ? "，取 testVersion 作为 If-Match。本例中策略版本为 3，测试版本为 2。" :
        " and quote testVersion in If-Match. Here the policy version is 3 and the test version is 2."}
    </p>}
    {op.id === "updateAppOrigins" && <p>
      {zh ? "用 policies:read " : "Use policies:read to "}
      <DocLink href={url(lang, "management/api/getPolicies")}>{zh ? "读取策略" : "read the policies"}</DocLink>
      {zh ? "。将 version 加双引号后填入 If-Match，将 testVersion 填入请求体。" :
        ". Quote version in If-Match and put testVersion in the body."}
    </p>}
    {op.id === "rotateAppSecret" && <p>
      <DocLink href={url(lang, "management/api/getApp")}>{zh ? "读取应用" : "Read the application"}</DocLink>
      {zh ? "，将 version 加双引号后填入 If-Match。请求无需正文。" : ", quote its version in If-Match and omit the request body."}
    </p>}
    {op.id === "revokeAppSession" && <p>
      <DocLink href={url(lang, "management/api/listAppSessions")}>{zh ? "列出应用会话" : "List application sessions"}</DocLink>
      {zh ? "，将目标会话的 version 加双引号后填入 If-Match。请求无需正文。" :
        ", quote the selected session’s version in If-Match and omit the request body."}
    </p>}
    {op.id === "publishPolicies" && <><p>{zh ?
      "先读取当前策略。保留完整的 book 和 testVersion，将核对过的请求体保存到本机 request.json。" :
      "Read the current policy first. Keep the complete book and testVersion and save the reviewed body as request.json locally."}</p>
      <Code compact lang={lang} title={zh ? "request.json（示例）" : "request.json (example)"}>{JSON.stringify(inputs[op.id], null, 2)}</Code>
    </>}
    <Code compact title="Bash" lang={lang}>{request(op, version)}</Code>
    <Section id="response">{zh ? "返回结果" : "Response"}</Section>
    {response && <Code compact title={"200   ·   application/json" + (op.write ? zh ? "（预览）" : " (preview)" : "")} lang={lang}>
      {list ? `{
  "items": [
    { ${Object.entries(app).map(([key, value]) => `"${key}": ${JSON.stringify(value)}`).join(", ")} }
  ],
  "nextCursor": null
}` : JSON.stringify(response, null, 2)}
    </Code>}
    {op.id === "getApp" && <p>{zh ?
      "示例为自托管响应。托管版不返回 environment。用途为 reader 时，group 为 null。" :
      "The example shows a self-hosted response. Hosted deployments omit environment. For reader applications, group is null."}</p>}
    {op.parameters.some(p => p.name === "cursor") && <p>{zh ?
      "当 nextCursor 为 null 时，已读取最后一页。没有可见结果时，items 为空数组。" :
      "A null nextCursor marks the last page. The items array is empty if there are no visible results."}</p>}
    {op.write && <p>{zh ? "正式提交后保存 requestId 与 operationId。202 且 state 为 pending 表示仍需持有人确认。" :
      "Keep requestId and operationId after submission. A 202 with state pending needs owner confirmation."}{" "}
      <DocLink href={url(lang, "management/api/getOperation")}>{zh ? "查看操作状态" : "Check operation status"}</DocLink></p>}
    {op.responses["201"] && <p>{op.id === "createApp"
      ? (zh ? "201 表示应用已创建，初始状态为停用。即使自动执行，凭据也会单独排队交付。" :
        "201 means the application was created disabled. Credentials are queued separately even in automatic mode.")
      : (zh ? "201 表示权限组已创建，请保存 key 和 version。" : "201 means the group was created. Keep its key and version.")}</p>}
    {(op.id === "rotateAppSecret" || op.id === "createApp") && <p>
      {op.id === "rotateAppSecret" && (zh ? "本人批准后，202 中的 " : "After owner approval, a 202 with ")}
      <code>delivery: "pending"</code>{zh ?
        " 表示凭据已排队等待独立交付。审批通过后仍需通过专用流程领取，API、SDK 和 MCP 均不返回密钥。" :
        " means credentials are queued for separate delivery. After approval, use the dedicated delivery process. The API, SDK and MCP never return the secret."}
    </p>}
    {["revokeSession", "revokeSessions", "updateUser"].includes(op.id) && <p>
      {op.id === "updateUser" ? (zh ? "停用用户后，200 中的 " : "After disabling a user, a 200 with ") :
        (zh ? "撤销设备会话后，202 中的 " : "After device session revocation, a 202 with ")}
      <code>applicationLogout: "unconfirmed"</code>{zh ?
        " 表示仍未确认应用端会话是否结束。请到相应应用核对退出结果。" :
        " means application logout is still unconfirmed. Check the session in the application."}
    </p>}
    <div className="response-schemas">{Object.entries(op.responses).filter(([status]) => status.startsWith("2")).map(([status, schema]) =>
      <SchemaDetails key={status} lang={lang} label={status + (zh ? " 响应字段" : " response fields")} schema={schema}/>
    )}
      <details className="schema-details">
        <summary>{zh ? "SDK 方法、CLI 命令和 MCP 工具" : "SDK methods, CLI command and MCP tool"}</summary>
        <dl>
          <div><dt>operationId</dt><dd><code>{op.id}</code></dd></div>
          <div><dt><DocLink href={url(lang, "management/sdk")}>Node.js</DocLink></dt><dd><code>client.{op.id}</code></dd></div>
          <div><dt><DocLink href={url(lang, "management/sdk") + "#python"}>Python</DocLink></dt><dd><code>client.{clients.python}</code></dd></div>
          <div><dt><DocLink href={url(lang, "sdk") + "?version=" + previewVersion + "&package=cli#packages"}>CLI</DocLink></dt><dd><code>create-authority management {clients.cli}</code></dd></div>
          <div><dt><DocLink href={url(lang, "management/mcp")}>MCP</DocLink></dt><dd><code>{clients.mcp}</code></dd></div>
        </dl>
      </details>
    </div>
    </div>
    </div>
  </>;
}
