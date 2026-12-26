import { catalogApp } from "../src/server/admin/catalog";
import { hash, statusReport } from "../src/server/ops/readback";
import { operatorTransport } from "../src/server/ops/transport";

async function main() {
  const targets = process.argv.slice(2).map((value) => {
    const [key, environment, ...rest] = value.split("/");
    if (rest.length) throw new Error("Invalid target");
    return {
      application: catalogApp.parse(key),
      environment: catalogApp.optional().parse(environment),
    };
  });
  const { issuer, health, publicProbe } = operatorTransport(process.env);
  const [ready, publicBoundary, metadata] = await Promise.all([
    health("ready"),
    publicProbe("/internal/health/ready"),
    publicProbe("/api/auth/.well-known/openid-configuration"),
  ]);
  if (!ready.ok || !metadata.ok || ![403, 404].includes(publicBoundary.status)) throw new Error();
  const state = statusReport.parse(await ready.json());
  const oidc = await metadata.json();
  if (
    state.issuerFingerprint !== hash(issuer) ||
    oidc.issuer !== issuer ||
    oidc.jwks_uri !== `${issuer}/jwks` ||
    oidc.token_endpoint !== `${issuer}/oauth2/token` ||
    oidc.userinfo_endpoint !== `${issuer}/oauth2/userinfo` ||
    !oidc.token_endpoint_auth_methods_supported?.includes("client_secret_basic") ||
    !oidc.grant_types_supported?.includes("authorization_code") ||
    !oidc.response_types_supported?.includes("code") ||
    oidc.authorization_endpoint !== `${issuer}/oauth2/authorize` ||
    !oidc.code_challenge_methods_supported?.includes("S256")
  )
    throw new Error();
  console.log(JSON.stringify(state));
  if (
    state.unregistered ||
    state.clients.some((row) => row.enabled && !row.active) ||
    targets.some(
      ({ application, environment }) =>
        !state.clients.some(
          (row) =>
            row.application === application &&
            (!environment || row.environment === environment) &&
            row.active,
        ),
    )
  )
    process.exitCode = 2;
}
main().catch(() => {
  console.error(
    "Read-back unavailable or inconsistent. Check TLS, trusted origins, published metadata and gateway isolation.",
  );
  process.exitCode = 2;
});
