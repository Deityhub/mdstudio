// A writer's GitHub connection, independent of HTTP. Signing in with GitHub (../auth/github.ts)
// asks for no repository access and keeps no token. Connecting is a separate, explicit step that
// asks for it, and the tokens are kept sealed so publishing can use them later: an access token
// that expires after 8 hours, plus the refresh token that renews it (and that GitHub replaces on
// every use, see tokens.ts), and when each stops working.
import { eq } from "drizzle-orm";
import { githubConnections } from "../../../infra/db/schema";
import type { Db } from "../db";
import { type GithubApp, type GithubUrls, exchangeCode, githubViewer, revokeToken } from "./client";
import { openToken, sealToken } from "./crypto";

/** Public repositories and gists by default; `repo` only when the writer asks for private ones.
 * `offline_access` is the one scope GitHub Apps take: it asks for an expiring access token and a
 * refresh token even on an app that is not configured to issue them (and, from January 2027, every
 * new app issues only expiring tokens anyway). A token without an expiry simply keeps no refresh
 * token (tokens.ts). */
export const PUBLIC_SCOPE = "public_repo gist offline_access";
export const PRIVATE_SCOPE = "repo gist offline_access";

const canWrite = (scope: string) => /(^| )(public_repo|repo)( |$)/.test(scope);

export async function connectGithub(
  db: Db,
  key: CryptoKey,
  app: GithubApp,
  urls: GithubUrls,
  userId: string,
  input: { code: string; verifier: string; redirectUri: string },
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
): Promise<
  | { ok: true; login: string; scope: string }
  | { ok: false; error: "github_failed" | "github_scope" }
> {
  const grant = await exchangeCode(urls, app, input, fetchFn);
  if (!grant) return { ok: false, error: "github_failed" };
  if (!canWrite(grant.scope)) return { ok: false, error: "github_scope" };
  const who = await githubViewer(urls, grant.token, fetchFn);
  if (!who) return { ok: false, error: "github_failed" };

  const row = {
    githubUserId: who.id,
    login: who.login,
    scope: grant.scope,
    tokenSealed: await sealToken(key, grant.token, userId),
    refreshTokenSealed: grant.refreshToken
      ? await sealToken(key, grant.refreshToken, userId)
      : null,
    // No expires_in means GitHub issued a token that never expires: both stay null and it is used
    // as it is forever.
    tokenExpiresAt: grant.expiresIn !== undefined ? now + grant.expiresIn * 1000 : null,
    refreshTokenExpiresAt:
      grant.refreshExpiresIn !== undefined ? now + grant.refreshExpiresIn * 1000 : null,
    updatedAt: now,
  };
  await db
    .insert(githubConnections)
    .values({ userId, createdAt: now, ...row })
    .onConflictDoUpdate({ target: githubConnections.userId, set: row });
  return { ok: true, login: who.login, scope: grant.scope };
}

export type ConnectionStatus =
  { connected: false } | { connected: true; login: string; private: boolean };

export async function connectionStatus(db: Db, userId: string): Promise<ConnectionStatus> {
  const [row] = await db
    .select({ login: githubConnections.login, scope: githubConnections.scope })
    .from(githubConnections)
    .where(eq(githubConnections.userId, userId));
  if (!row) return { connected: false };
  return { connected: true, login: row.login, private: /(^| )repo( |$)/.test(row.scope) };
}

/** The account's GitHub token, or null when not connected or when it cannot be opened (the key changed). */
export async function githubToken(db: Db, key: CryptoKey, userId: string) {
  const [row] = await db
    .select({ sealed: githubConnections.tokenSealed })
    .from(githubConnections)
    .where(eq(githubConnections.userId, userId));
  return row ? openToken(key, row.sealed, userId) : null;
}

/** Revokes the token at GitHub (if it can) and forgets it. False when nothing was connected. */
export async function disconnectGithub(
  db: Db,
  key: CryptoKey,
  app: GithubApp,
  urls: GithubUrls,
  userId: string,
  fetchFn: typeof fetch = fetch,
) {
  const token = await githubToken(db, key, userId);
  if (token) await revokeToken(urls, app, token, fetchFn);
  const gone = await db
    .delete(githubConnections)
    .where(eq(githubConnections.userId, userId))
    .returning({ id: githubConnections.userId });
  return gone.length > 0;
}
