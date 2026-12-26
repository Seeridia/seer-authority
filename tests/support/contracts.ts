import assert from "node:assert/strict";
import SwaggerParser from "@apidevtools/swagger-parser";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { z } from "zod";

const media = z.object({
  "application/json": z.object({
    schema: z.record(z.string(), z.unknown()),
    example: z.unknown().optional(),
  }),
});
const document = z.object({
  openapi: z.literal("3.1.0"),
  paths: z.record(
    z.string(),
    z.object({
      post: z.object({
        requestBody: z.object({ content: media }),
        responses: z.record(z.string(), z.object({ content: media.optional() })),
      }),
    }),
  ),
});

async function readContract() {
  const parsed = await SwaggerParser.validate("docs/contracts/access.openapi.yaml", {
    resolve: { external: false },
  });
  const { paths } = document.parse(parsed);
  assert.deepEqual(Object.keys(paths).sort(), ["/check", "/exchange", "/notices", "/release"]);
  const ajv = new Ajv2020({ strict: true });
  addFormats(ajv);
  for (const { post } of Object.values(paths)) {
    for (const entry of [post.requestBody, ...Object.values(post.responses)]) {
      const format = entry.content?.["application/json"];
      if (!format) continue;
      const valid = ajv.compile(format.schema);
      if (format.example !== undefined) assert.ok(valid(format.example));
    }
  }
  return { paths, ajv };
}

let contract: ReturnType<typeof readContract> | undefined;
export async function validateAccess(method: string, body: object, response: Response) {
  contract ??= readContract();
  const { paths, ajv } = await contract;
  const operation = paths[`/${method}`]?.post;
  assert.ok(operation);
  const request = operation.requestBody.content["application/json"].schema;
  assert.equal(ajv.validate(request, body), response.status !== 400);
  const expected = operation.responses[String(response.status)];
  assert.ok(expected, "undocumented access status");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  if (!expected.content) {
    assert.equal(response.status, 204);
    assert.equal(response.body, null);
    return;
  }
  const payload = await response.clone().json();
  assert.ok(
    ajv.validate(expected.content["application/json"].schema, payload),
    "invalid access body",
  );
}
