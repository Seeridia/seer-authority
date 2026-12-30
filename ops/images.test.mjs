import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { database, release, selectImage } from "./images.mjs";

const sha = body => "sha256:" + createHash("sha256").update(body).digest("hex");
const linux = { os: "linux", architecture: "amd64" };
const image = { platform: linux, digest: sha("app") };
const index = (...manifests) => Buffer.from(JSON.stringify({ schemaVersion: 2, manifests }));

test("the release selects one runnable manifest and keeps the attested index", () => {
  const web = index({ platform: { os: "unknown", architecture: "unknown" } }, image);
  const jobs = index({ ...image, digest: sha("job") });
  const manifest = release({
    GITHUB_SHA: "a".repeat(40), GITHUB_REPOSITORY: "example/authority",
    GITHUB_REF_NAME: "v" + JSON.parse(readFileSync("package.json")).version,
    WEB: sha(web), JOBS: sha(jobs),
  }, { web, jobs });
  assert.equal(manifest.images.web.manifest, image.digest);
  assert.equal(manifest.images.jobs.index, sha(jobs));
  assert.equal(manifest.releaseId, "a".repeat(24));
  assert.deepEqual(manifest.database, database("."));
});

test("an ambiguous platform, wrong digest or missing image stops a release", () => {
  for (const value of [index(), index(image, image), index({ ...image, digest: "latest" }),
    index({ ...image, platform: { ...linux, architecture: "arm64" } })]) {
    assert.throws(() => selectImage(value, sha(value)));
  }
  assert.throws(() => selectImage(index(image), sha("different")));
});
