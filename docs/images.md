# Verify a release

A release contains two Linux amd64 images. The web process and TLS gateway use the same image with separate entrypoints and credentials. The jobs image runs migrations and maintenance. Use the matching pair for an upgrade.

## Verify provenance and checksums

Use GitHub CLI with an authenticated read-only session. Set the version to the tag you intend to install. In a new directory, run the following commands.

```sh
set -eu
repo=Seeridia/seer-authority
version=v0.4.0
gh release download "$version" --repo "$repo"
for asset in release.json SHA256SUMS; do
  gh attestation verify "$asset" --repo "$repo" \
    --signer-workflow "$repo/.github/workflows/images.yml" \
    --source-ref "refs/tags/$version" --deny-self-hosted-runners
done
sha256sum -c SHA256SUMS
```

If you have already reviewed a source commit, add `--source-digest "$commit"` to both verification commands. Stop on any failure. Recheck the repository, version and downloaded files before retrying. Version 0.1.0 predates these attestations.

## Install or mirror the images

Follow the [self-hosting guide](self-host.md) with the verified `images.env`. It pins each executable image to its platform manifest. `release.json` also lists each parent index, including the build provenance and SBOM descriptors, the full commit, a short release ID and the ordered database migrations. The existing registry package names are stable across the GitHub repository rename.

For v0.4.0, check that the last tag in `release.json` under `database.migrations` is `0016_connection_policy`. The migration list and database grants are unchanged from v0.3.0. Use the deployment files and `ops/grants.sql` from the same Git tag.

For offline installation, use `docker load --input seer-authority-linux-amd64.tar.gz` and `offline.env` after checking the archive. For a registry mirror, use the exact Linux amd64 manifest and verify the destination. Repeat with `SEER_JOBS_IMAGE` and a distinct destination for jobs.

```sh
set -eu
. ./images.env
target=registry.example.org/identity/web:v0.4.0
skopeo copy --preserve-digests "docker://$SEER_IMAGE" "docker://$target"
skopeo inspect --raw "docker://$target" > manifest.json
test "sha256:$(sha256sum manifest.json | cut -d ' ' -f 1)" = "${SEER_IMAGE##*@}"
```

A registry that converts the manifest cannot serve as an exact mirror. Keep the original image and investigate the registry configuration. Compare the running gateway's `X-Seer-Release` header with `releaseId` after deployment. Check the container image digest separately.
