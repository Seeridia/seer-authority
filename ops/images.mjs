import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const digest = /^sha256:[a-f0-9]{64}$/;
const repositories = {
  web: "ghcr.io/seeridia/seer-authority-oss",
  jobs: "ghcr.io/seeridia/seer-authority-oss-jobs",
};

// An index can also contain SBOM and provenance descriptors. Never deploy an
// arbitrary first entry or silently pick between two variants of one platform.
export function selectImage(indexBytes, expected) {
  assert.equal("sha256:" + sha(indexBytes), expected, "Unexpected image index");
  const index = JSON.parse(indexBytes);
  assert.equal(index.schemaVersion, 2);
  const matches = index.manifests.filter(({ platform }) =>
    platform?.os === "linux" && platform.architecture === "amd64" && !platform.variant,
  );
  assert.equal(matches.length, 1, "Expected one Linux amd64 image");
  assert.match(matches[0].digest, digest);
  return matches[0].digest;
}

export function database(root) {
  const read = path => readFileSync(root + "/" + path);
  const journal = "drizzle/meta/_journal.json";
  const files = readdirSync(root + "/drizzle").filter(name => name.endsWith(".sql")).sort();
  const entries = JSON.parse(read(journal)).entries;
  assert.ok(files.length && entries.length === files.length);
  const migrations = entries.map(({ idx, tag, when }, i) => {
    assert.equal(idx, i);
    assert.match(tag, /^[0-9]{4}_[a-z0-9_]+$/);
    assert.equal(files[i], tag + ".sql");
    assert.ok(Number.isSafeInteger(when) && when > (entries[i - 1]?.when ?? 0));
    return { tag, when, sha256: sha(read("drizzle/" + tag + ".sql")) };
  });
  const hash = createHash("sha256");
  for (const path of [...files.map(name => "drizzle/" + name), journal, "ops/grants.sql"]) {
    hash.update(path).update("\0").update(read(path)).update("\0");
  }
  return { sha256: hash.digest("hex"), migrations };
}

export function release(env, indexes) {
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA: commit, GITHUB_REF_NAME: tag } = env;
  assert.match(repository, /^[a-z0-9-]+\/[a-z0-9-]+$/i);
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.match(tag, /^v[0-9]+\.[0-9]+\.[0-9]+$/);
  assert.equal("v" + JSON.parse(readFileSync("package.json")).version, tag);
  const images = {};
  for (const [role, name] of Object.entries(repositories)) {
    const index = env[role.toUpperCase()];
    const manifest = selectImage(indexes[role], index);
    images[role] = { name, index, manifest };
  }
  assert.notEqual(images.web.manifest, images.jobs.manifest);
  return {
    format: 1, repository, commit, tag, releaseId: commit.slice(0, 24),
    platform: "linux/amd64", images, database: database("."),
  };
}

if (import.meta.main) {
  const data = release(process.env, {
    web: readFileSync("web.index.json"), jobs: readFileSync("jobs.index.json"),
  });
  const { web, jobs } = data.images;
  writeFileSync("bundle/release.json", JSON.stringify(data, null, 2) + "\n");
  writeFileSync("bundle/images.env", "SEER_IMAGE=" + web.name + "@" + web.manifest +
    "\nSEER_JOBS_IMAGE=" + jobs.name + "@" + jobs.manifest + "\n");
}
