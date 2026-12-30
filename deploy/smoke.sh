#!/usr/bin/env bash
# Run from an unprivileged Ubuntu runner with local Docker, Node 24 and OpenSSL.
set -euo pipefail
umask 077
[[ $(uname -s) == Linux && $EUID != 0 ]] || { echo "Requires non-root Linux" >&2; exit 1; }
for bin in node docker curl jq openssl; do command -v "$bin" >/dev/null; done
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) process.exit(1)'

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
unset DOCKER_CONTEXT COMPOSE_PROFILES COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES
unset BETTER_AUTH_URL SEER_SERVICE_ORIGIN SEER_UID SEER_GID SEER_SMTP_HOST SEER_SMTP_PORT SEER_ALLOWED_CALLBACKS SEER_REGISTRATION_MODE
unset SEER_ADMIN_ORIGIN SEER_FRAME_ORIGIN SEER_PRIVATE_FRAME_ORIGIN
export DOCKER_HOST=unix:///var/run/docker.sock
docker compose version
docker version --format '{{.Server.Version}}'

id=$(openssl rand -hex 12)
project="seer-smoke-$id"
export SEER_IMAGE="$project-release:ci" SEER_JOBS_IMAGE="$project-jobs:ci"
export SEER_PUBLIC_PORT=0 SEER_PRIVATE_PORT=0 SEER_SERVICE_PORT=0 SEER_OPS_PORT=0
work=$(mktemp -d "/tmp/$project.XXXXXXXX")
stacks=()
tags=()
compose() {
  docker compose --project-name "$stack" --env-file "$work/deploy/.env" -f "$work/deploy/compose.yaml" "$@"
}
diagnose() {
  local role result
  compose ps -a --format 'table {{.Service}}\t{{.State}}\t{{.ExitCode}}\t{{.Health}}' 2>/dev/null
  for role in web edge; do
    compose ps --status running --services 2>/dev/null | grep -qx "$role" || continue
    # Re-run the exact probe. Never print container logs or arbitrary command output.
    if result=$(compose exec -T "$role" node /edge/health.mjs "$role" 2>&1); then
      echo "$role probe now passes" >&2
    elif [[ $result =~ ^health:(mount|connect|timeout|tls|http-[1-5][0-9][0-9]|response|identity|config)$ ]]; then
      echo "$role probe failed (${BASH_REMATCH[1]})" >&2
    else
      echo "$role probe unavailable (check image permissions and entrypoint)" >&2
    fi
  done
}
cleanup() {
  local result=$?
  trap - EXIT
  set +e
  for stack in "${stacks[@]}"; do
    if (( result )); then diagnose; fi
    compose down --volumes --timeout 10 || result=1
  done
  for tag in "${tags[@]}"; do
    docker image rm --no-prune "$tag" >/dev/null || result=1
  done
  if [[ $work == /tmp/"$project".???????? ]]; then rm -r -- "$work" || result=1; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Never read a checkout's deploy/.env or bind its state, even on a failed build.
mkdir "$work/deploy" "$work/ops"
cp "$repo"/deploy/{setup.mjs,compose.yaml,postgres.sh,roles.sql} "$work/deploy/"
cp "$repo"/ops/{Dockerfile,grants.sql} "$work/ops/"
cd "$work"
node deploy/setup.mjs --origin https://id.example.test
stack=$project
compose --profile tools config --quiet
for target in release jobs; do
  tag="$project-$target:ci"
  docker build --file "$repo/ops/Dockerfile" --target "$target" \
    --build-arg SEER_RELEASE_ID="$id" --tag "$tag" "$repo"
  tags+=("$tag")
done

port_for() {
  local address
  address=$(compose port web "$1")
  [[ $address =~ ^127\.0\.0\.1:([1-9][0-9]*)$ ]] || return 1
  printf '%s' "${BASH_REMATCH[1]}"
}
state="$work/deploy/.state"
request() {
  curl -q --noproxy '*' --silent --connect-timeout 3 --max-time 12 \
    --cacert "$state/authority/tls.ca" "$@"
}
expect_tls_rejection() {
  local code=0 result http bytes verified elapsed
  result=$(LC_ALL=C request --show-error --connect-to "$ops" "$@" -o /dev/null \
    -w '%{http_code} %{size_download} %{ssl_verify_result} %{time_appconnect}' \
    "$url" 2>"$work/tls-error") || code=$?
  read -r http bytes verified elapsed <<< "$result"
  if [[ $http == 000 && $bytes == 0 ]]; then
    if [[ $code == 35 || $code == 56 ]] &&
       grep -Eiq 'alert (certificate required|unknown ca|bad certificate|certificate unknown|handshake failure)' "$work/tls-error"; then
      return 0
    fi
    # A TLS 1.3 rejection can race curl's first write (broken pipe) or
    # its first read (empty reply/reset). Require verified server TLS.
    if [[ $verified == 0 && $elapsed =~ ^[0-9]+\.[0-9]+$ && $elapsed == *[1-9]* ]]; then
      if [[ $code == 52 || $code == 56 ]]; then return 0; fi
      if [[ $code == 55 ]] && grep -Eiq 'broken pipe|connection reset by peer' "$work/tls-error"; then
        return 0
      fi
    fi
  fi
  echo "Expected TLS client rejection, got curl status $code" >&2
  return 1
}
check_ops() {
  request -f --connect-to "$ops" --cert "$state/clients/ops-client.crt" --key "$state/clients/ops-client.key" "$url" |
    jq -e --arg fp "$fingerprint" '.status == "ready" and .issuerFingerprint == $fp' >/dev/null 2>&1
}
verify() {
  local public ops issuer fingerprint denied
  public="id.example.test:443:127.0.0.1:$(port_for 8443)"
  ops="access.id.example.test:443:127.0.0.1:$(port_for 9444)"
  issuer=https://id.example.test/api/auth
  fingerprint=$(printf '%s' "$issuer" | sha256sum | cut -d' ' -f1)
  request -f --connect-to "$public" "$issuer/.well-known/openid-configuration" |
    jq -e --arg issuer "$issuer" '.issuer == $issuer and .jwks_uri == ($issuer+"/jwks") and
      .authorization_endpoint == ($issuer+"/oauth2/authorize") and .token_endpoint == ($issuer+"/oauth2/token")' >/dev/null 2>&1
  request -f --connect-to "$public" "$issuer/jwks" |
    jq -er '.keys | select(length == 1) | .[0] | select(.kty == "RSA" and (has("d") | not)) | .kid | select(length > 0)' > "$work/$stack.kid" 2>/dev/null
  denied=$(request --connect-to "$public" -o /dev/null -w '%{http_code}' https://id.example.test/internal/health/ready)
  [[ $denied == 404 ]]
  local url=https://access.id.example.test/internal/health/ready
  check_ops
  expect_tls_rejection
  expect_tls_rejection --cert "$state/clients/service-client.crt" --key "$state/clients/service-client.key"
  check_ops
  compose run --no-deps --rm -T grants psql -XAtq -U seer_migrate -v ON_ERROR_STOP=1 -c "
    SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)
      AND NOT pg_has_role(rolname, 'seer_migrate', 'MEMBER')
      AND NOT has_schema_privilege(rolname, 'public', 'CREATE')
      AND NOT has_table_privilege(rolname, 'jwks', 'INSERT,UPDATE,DELETE')
      FROM pg_roles WHERE rolname = 'seer_web'" | grep -qx t
  compose exec -T web node -e '
    const fs = require("node:fs");
    const url = new URL(fs.readFileSync("/run/secrets/DATABASE_URL", "utf8"));
    if (!process.getuid() || url.username !== "seer_web" || fs.existsSync("/bootstrap") ||
        fs.existsSync("/run/source/password")) process.exit(1);
    fs.accessSync("/app/.next/cache", fs.constants.W_OK);
  ' 2>/dev/null
  echo "$stack passed discovery, JWKS, mTLS readiness and isolation"
}

stacks+=("$stack")
compose up -d --no-build --wait --wait-timeout 180
verify
compose run --no-deps --rm -T keys ops:keys status | jq -e --rawfile kid "$work/$stack.kid" \
  '.phase == "stable" and .active == ($kid | rtrimstr("\n"))' >/dev/null 2>&1
compose run --no-deps --rm -T job ops:maintain preview >/dev/null
compose run --no-deps --rm -T backup >"$work/backup.dump"
test -s "$work/backup.dump"

# Restore to another fresh project and volume. A lost/replaced key must fail CI.
stack="$project-restore"
stacks+=("$stack")
compose up -d --no-build --wait --wait-timeout 120 db
compose run --no-deps --rm -T restore <"$work/backup.dump"
compose up -d --no-build --wait --wait-timeout 180
verify
cmp "$work/$project.kid" "$work/$stack.kid"
echo "Backup restored with the original signing key"
