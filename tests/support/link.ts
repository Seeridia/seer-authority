import assert from "node:assert/strict";
import { memberOrigin, password } from "./member";
import type { agent } from "./protocol";

type Browser = ReturnType<typeof agent>;
const path = "/api/v1/identity/connections";
export async function ticket(response: Response) {
  assert.equal(response.status, 200);
  const url = new URL((await response.json()).location, memberOrigin);
  assert.equal(url.pathname, "/sign-in/link");
  const id = url.searchParams.get("ticket");
  assert.ok(id);
  return id;
}
export const link = (client: Browser, action: string, ticket: string) =>
  client.request(path, { action, ticket });
export const beginLink = async (
  client: Browser,
  portal = false,
  flow?: string | null,
  operation = "link",
  target = "github",
) =>
  ticket(
    await client.request(path, {
      action: "begin",
      operation,
      portal,
      target,
      flow: flow ?? undefined,
    }),
  );
export function callback(location: string, id = "github") {
  const url = new URL(location);
  const callback = new URL(`/api/v1/identity/${id}/callback`, memberOrigin);
  const state = url.searchParams.get("state");
  assert.ok(state);
  callback.searchParams.set("state", state);
  callback.searchParams.set("code", password());
  if (id === "github") callback.searchParams.set("iss", "https://github.com/login/oauth");
  return callback;
}
export async function authorize(client: Browser, proof: string, id = "github") {
  const res = await link(client, "authorize", proof);
  assert.equal(res.status, 200);
  return callback((await res.json()).location, id);
}
export async function targetProof(client: Browser, proof: string, id = "github") {
  const result = await client.visit(await authorize(client, proof, id));
  const next = result.searchParams.get("ticket");
  assert.ok(next);
  return next;
}
