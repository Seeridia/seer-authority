import { authorizationCodeRequest } from "better-auth/oauth2";
import { github } from "better-auth/social-providers";
import { z } from "zod";
import { isPlaceholderEmail } from "./address";

export const githubLogin = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/);
export type GithubIdentity = { id: string; email?: string; login?: string };
export type GithubProvider = {
  authorize: (state: string, verifier: string) => Promise<URL>;
  identify: (code: string, verifier: string) => Promise<GithubIdentity>;
};

const verifier = /^[a-zA-Z0-9._~-]{43,128}$/;
const grant = z.object({
  error: z.never().optional(),
  access_token: z.string().regex(/^[\w.~+/-]+=*$/),
  token_type: z.string().regex(/^bearer$/i),
});
const profile = z.object({
  id: z.int().positive(),
  login: githubLogin.optional().catch(undefined),
});
const emails = z.array(
  z.object({
    email: z.email().max(254),
    primary: z.boolean(),
    verified: z.boolean(),
  }),
);

async function request(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, redirect: "error", cache: "no-store" });
  if (response.status !== 200) {
    await response.body?.cancel();
    return undefined;
  }
  return response.json();
}

async function primaryEmail(init: RequestInit) {
  const entries = emails.parse(await request("https://api.github.com/user/emails", init));
  const primary = entries.filter((entry) => entry.primary);
  if (primary.length === 1 && primary[0]?.verified && !isPlaceholderEmail(primary[0].email))
    return primary[0].email;
}

export function githubFromEnv(
  env: NodeJS.ProcessEnv,
  origin: string,
  prefix = "GITHUB",
): GithubProvider | undefined {
  const clientId = env[`${prefix}_CLIENT_ID`]?.trim();
  const clientSecret = env[`${prefix}_CLIENT_SECRET`]?.trim();
  if (!clientId || !clientSecret) return undefined;
  if (!origin.startsWith("https://") || URL.parse(origin)?.origin !== origin)
    throw new Error("Expected a canonical HTTPS origin");

  const redirectURI = `${origin}/api/v1/identity/github/callback`;
  const provider = github({ clientId, disableDefaultScope: true, scope: ["user:email"] });
  return {
    async authorize(state, codeVerifier) {
      if (!state?.trim() || !verifier.test(codeVerifier))
        throw new Error("Invalid GitHub authorization input");
      return provider.createAuthorizationURL({ state, codeVerifier, redirectURI });
    },
    async identify(code, codeVerifier) {
      if (!code?.trim() || !verifier.test(codeVerifier))
        throw new Error("Invalid GitHub exchange input");
      // Build the standard form without the provider's upstream error logging.
      try {
        const signal = AbortSignal.timeout(5000);
        const form = await authorizationCodeRequest({
          options: { clientId, clientSecret },
          code,
          codeVerifier,
          redirectURI,
        });
        const token = grant.parse(
          await request("https://github.com/login/oauth/access_token", {
            method: "POST",
            ...form,
            signal,
          }),
        );
        const api = {
          signal,
          headers: {
            Authorization: `Bearer ${token.access_token}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "seer-authority",
            "X-GitHub-Api-Version": "2026-03-10",
          },
        };
        const data = profile.parse(await request("https://api.github.com/user", api));
        const identity: GithubIdentity = { id: String(data.id) };
        if (data.login) identity.login = data.login;
        // A missing email proof does not invalidate an established GitHub subject.
        const email = await primaryEmail(api).catch(() => undefined);
        if (email) identity.email = email;
        return identity;
      } catch {
        throw new Error("GitHub authentication failed");
      }
    },
  };
}
