FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS node
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 BETTER_AUTH_TELEMETRY=false DO_NOT_TRACK=1 NODE_ENV=production

FROM node AS dependencies
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY LICENSE NOTICE ./
COPY scripts/licenses.mjs scripts/
COPY src/components/ui/SHADCN-LICENSE.md src/components/ui/
RUN --network=none node scripts/licenses.mjs images && chmod -R a+rX licenses

FROM dependencies AS build
COPY next.config.ts tsconfig.json postcss.config.mjs ./
COPY scripts/prepare-build.mjs scripts/standalone.mjs scripts/
COPY public public
COPY src src
ARG SEER_RELEASE_ID
# Build artifacts must be readable by the unprivileged host uid specified in Compose.
RUN --network=none npm run build && test -s .next/standalone/server.js && \
    mkdir -p .next/standalone/.next/cache && chmod -R a+rX .next/standalone

# Assemble the target architecture's loader and runtime libraries. The final
# services contain neither a shell nor npm, compilers or package managers.
FROM node AS runtime-files
# Pre-create the parents so a file COPY with mode 0644 cannot leave the
# unprivileged healthcheck or gateway without directory search permission.
RUN --network=none set -eu; mkdir -p /runtime/app/licenses; install -d -m 0755 /runtime/edge /runtime/ops; \
    cp /usr/local/LICENSE /runtime/app/licenses/Node-LICENSE; \
    for file in /usr/share/doc/libc6/copyright /usr/share/doc/libgcc-s1/copyright \
        /usr/share/doc/libstdc++6/copyright /usr/share/doc/libatomic1/copyright \
        /usr/share/common-licenses/GPL-* /usr/share/common-licenses/LGPL-*; do \
      if [ -f "$file" ]; then cp -L --parents "$file" /runtime; fi; \
    done; \
    cp -L --parents /usr/local/bin/node /etc/passwd /etc/group /etc/nsswitch.conf /lib/*/libresolv.so.2 /runtime; \
    ldd /usr/local/bin/node | awk '$3 ~ /^\// {print $3} $1 ~ /^\// {print $1}' | \
      xargs -r cp -L --parents -t /runtime

FROM scratch AS runtime
COPY --from=runtime-files /runtime/ /
# Shared inventory includes the build tools and tsx used by the jobs image.
COPY --from=dependencies /app/licenses /app/licenses
ENV PATH=/usr/local/bin:/usr/bin HOME=/tmp NEXT_TELEMETRY_DISABLED=1 BETTER_AUTH_TELEMETRY=false DO_NOT_TRACK=1 NODE_ENV=production
WORKDIR /app
USER node

FROM runtime AS web
COPY --from=build /app/.next/standalone ./
COPY --chmod=644 ops/launch.mjs ./
ENV HOSTNAME=127.0.0.1 PORT=3000
ENTRYPOINT ["node", "launch.mjs", "web"]

FROM node AS job-deps
COPY package.json package-lock.json ./
# Only promote the lockfile's tsx and keep the server's direct imports.
RUN --mount=type=cache,target=/root/.npm node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync("package.json"));
const lock = JSON.parse(readFileSync("package-lock.json"));
const names = ["@better-auth/oauth-provider", "@better-auth/passkey", "@simplewebauthn/server", "better-auth", "drizzle-orm",
               "jose", "nodemailer", "otpauth", "pg", "qrcode", "zod"];
const deps = Object.fromEntries(names.map(name => [name, pkg.dependencies[name]]));
deps.tsx = pkg.devDependencies.tsx;
for (const p of [pkg, lock.packages[""]]) {
  p.dependencies = deps;
  delete p.devDependencies;
}
writeFileSync("package.json", JSON.stringify(pkg));
writeFileSync("package-lock.json", JSON.stringify(lock));
JS
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund

COPY --chmod=644 tsconfig.json ./
COPY src/server src/server
COPY src/lib/email-code.ts src/lib/management.ts src/lib/membership.ts src/lib/policy.ts src/lib/portal.ts src/lib/
COPY --chmod=644 public/visuals/a-wide.svg public/visuals/brand-header.png ./public/visuals/
COPY drizzle drizzle
COPY --chmod=644 deploy/ensure-keys.mjs deploy/verify-smtp.mjs deploy/lookup.mjs deploy/
COPY --chmod=644 scripts/migrate.ts scripts/mail-drain.ts scripts/bootstrap.ts scripts/credentials.ts scripts/keys.ts scripts/maintenance.ts scripts/
COPY --chmod=644 ops/launch.mjs ./
RUN --network=none node --import tsx --input-type=module -e 'await import("./src/server/ops/keys.ts")'
RUN --network=none rm package-lock.json && chmod -R a+rX /app

FROM runtime AS jobs
COPY --from=job-deps /app ./
ENTRYPOINT ["node", "launch.mjs"]

FROM runtime AS gateway
ARG SEER_RELEASE_ID
ENV SEER_RELEASE_ID=${SEER_RELEASE_ID}
COPY --chmod=644 ops/gateway.mjs ./
ENTRYPOINT ["node", "gateway.mjs"]

# Both roles run the same release, with separate secret mounts and entrypoints.
FROM web AS release
ARG SEER_RELEASE_ID
ENV SEER_RELEASE_ID=${SEER_RELEASE_ID}
COPY --from=gateway /app/gateway.mjs /ops/gateway.mjs
COPY --chmod=644 deploy/edge.mjs deploy/health.mjs /edge/
# Run as the final non-root user in scratch. Imports must not open listeners.
RUN --network=none ["/usr/local/bin/node", "--input-type=module", "-e", "await import('/edge/health.mjs'); await import('/edge/edge.mjs')"]
