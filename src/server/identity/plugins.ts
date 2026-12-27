import { type OAuthOptions, oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import type { BetterAuthPlugin } from "better-auth";
import { jwt, twoFactor, username } from "better-auth/plugins";
import { generateOpaqueAccessToken } from "../provider/token-binding";
import { centerSession } from "./center";
import { frameVerification } from "./verification";

type PolicyHooks = Pick<
  OAuthOptions<string[]>,
  | "postLogin"
  | "customTokenResponseFields"
  | "customUserInfoClaims"
  | "customIdTokenClaims"
  | "clientPrivileges"
>;

// Keep CLI schema generation and the running server on the same plugin set.
export function identityPlugins(issuer: string, policy: PolicyHooks) {
  const { origin, hostname } = new URL(issuer);
  return [
    centerSession,
    username({ minUsernameLength: 3, maxUsernameLength: 30 }),
    passkey({
      origin: frameVerification.getStore()?.origin ?? origin,
      rpID: hostname,
      rpName: "SEER Authority",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    }),
    twoFactor({ issuer: "SEER Authority" }),
    jwt({
      disableSettingJwtHeader: true,
      jwt: { issuer },
      jwks: { keyPairConfig: { alg: "RS256" } },
    }),
    oauthProvider({
      loginPage: "/sign-in",
      consentPage: "/consent",
      scopes: ["openid", "email", "profile", "groups"],
      requireOpenId: true,
      grantTypes: ["authorization_code"],
      // The provider signs browser continuations with this same lifetime.
      // beforeVerification caps the stored one-use code separately at 60s.
      codeExpiresIn: 600,
      accessTokenExpiresIn: 300,
      generateOpaqueAccessToken,
      idTokenExpiresIn: 300,
      allowDynamicClientRegistration: false,
      allowUnauthenticatedClientRegistration: false,
      clientPrivileges: () => false,
      resourcePrivileges: () => false,
      ...policy,
    }),
  ] satisfies [BetterAuthPlugin, ...BetterAuthPlugin[]];
}
