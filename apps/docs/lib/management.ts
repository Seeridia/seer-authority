import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Lang, SearchItem } from "./navigation";
import { notes } from "./management-copy";

const contract = JSON.parse(readFileSync(resolve(process.cwd(), "../../docs/contracts/management.openapi.json"), "utf8"));
export const apiBase: string = contract.servers[0].url;
if (!/^\/api\/management\/v\d+$/.test(apiBase)) throw new Error("Expected a relative management API prefix");

export type Schema = {
  type?: string | string[];
  enum?: string[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minLength?: number;
  maxItems?: number;
  minItems?: number;
  uniqueItems?: boolean;
  minProperties?: number;
  default?: unknown;
  format?: string;
  pattern?: string;
  items?: Schema | false;
  prefixItems?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  const?: boolean;
  properties?: Record<string, Schema>;
  required?: string[];
};
export type Field = { name: string; required?: boolean; schema: Schema };
type Parameter = Field & { in: "query" | "path" | "header" };
type JsonPayload = { content: { "application/json": { schema: Schema } } };
type Operation = {
  operationId: string;
  summary: string;
  parameters?: Parameter[];
  "x-scopes": string[];
  requestBody?: JsonPayload;
  responses: Record<string, JsonPayload>;
};
export type Endpoint = {
  slug: string;
  id: string;
  path: string;
  method: string;
  summary: string;
  scopes: string[];
  parameters: Parameter[];
  body?: Schema;
  responses: Record<string, Schema>;
  write: boolean;
};

// Server-only. Build a narrow projection instead of publishing the source document or its examples.
const methods = ["get", "post", "put", "patch", "delete", "head", "options", "trace"];
export const operations = new Map<string, Endpoint>();
for (const [path, item] of Object.entries<Record<string, Operation>>(contract.paths)) {
  for (const [method, spec] of Object.entries(item)) {
    if (!methods.includes(method)) continue;
    const id = spec.operationId;
    const slug = id === "listApps" ? "management/api" : "management/api/" + id;
    if (!id || !/^[a-zA-Z][\w-]*$/.test(id) || operations.has(slug)) throw new Error("Invalid or duplicate management operation ID");
    const parameters = spec.parameters ?? [];
    operations.set(slug, {
      slug, id, method: method.toUpperCase(), path, summary: spec.summary, scopes: spec["x-scopes"],
      parameters, body: spec.requestBody?.content["application/json"].schema,
      responses: Object.fromEntries(Object.entries(spec.responses).map(([status, payload]) =>
        [status, payload.content["application/json"].schema])),
      write: parameters.some(p => p.name === "Idempotency-Key"),
    });
  }
}
if (!operations.has("management/api")) throw new Error("Missing listApps in management OpenAPI");

const resources: Record<string, [string, string]> = {
  apps: ["应用", "Applications"], users: ["用户", "Users"], groups: ["权限组", "Groups"],
  me: ["身份", "Identity"], policies: ["访问策略", "Policies"], settings: ["设置", "Settings"],
  "audit-events": ["活动记录", "Audit events"], operations: ["操作", "Operations"],
};

export function operationMeta(lang: Lang, operation: Endpoint) {
  const { id, path, method, summary } = operation;
  const [en, zhDescription, enDescription] = notes[id] ?? [];
  const group = resources[path.split("/")[1]]?.[lang === "zh" ? 0 : 1] ?? "API";
  return {
    title: lang === "zh" ? summary : en ?? id,
    description: (lang === "zh" ? zhDescription : enDescription) ?? method + " " + apiBase + path,
    group,
  };
}

export function clientsFor(id: string) {
  const python = id.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase());
  return { python, cli: python.replaceAll("_", "-"), mcp: "seer_" + python };
}

export function operationSearch(lang: Lang, operation: Endpoint): SearchItem {
  const { slug, method, path, id, scopes, parameters, body, responses } = operation;
  const { title, description } = operationMeta(lang, operation);
  const { python, cli, mcp } = clientsFor(id);
  return {
    lang, slug, id: "", heading: title, title: method + " " + apiBase + path,
    identifiers: [id, mcp, python, cli, ...scopes],
    body: [description, "OpenAPI", "client." + id, "client." + python, "create-authority management " + cli, ...parameters.map(p => p.name),
      ...new Set([...(body ? [body] : []), ...Object.values(responses)].flatMap(variantsOf)
        .flatMap(s => fieldsOf(s).map(field => field.name))), ...Object.keys(responses)].join(" "),
  };
}

export function variantsOf(schema: Schema): Schema[] {
  const choices = schema.oneOf ?? schema.anyOf;
  return choices ? choices.flatMap(variantsOf) : [schema];
}

export function fieldType(schema: Schema): string {
  if (schema.anyOf) return schema.anyOf.map(fieldType).join(" | ");
  if (schema.const !== undefined) return String(schema.const);
  const item = schema.items || schema.prefixItems?.[0];
  if (item && (schema.type === "array" || Array.isArray(schema.type) && schema.type.includes("array"))) {
    return fieldType(item) + "[]" + (schema.type.includes("null") ? " | null" : "");
  }
  return Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type ?? "object";
}

export function fieldsOf(schema: Schema, prefix = ""): Field[] {
  return Object.entries(schema.properties ?? {}).flatMap(([key, value]): Field[] => {
    const name = prefix + key;
    const children = value.items ? fieldsOf(value.items, name + "[].") : fieldsOf(value, name + ".");
    return [{ name, schema: value, required: schema.required?.includes(key) }, ...children];
  });
}
