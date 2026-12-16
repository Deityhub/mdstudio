// The GitHub connection's tokens, opened when publishing needs them. A connection made with an
// expiring token (GitHub Apps issue them by default, and `offline_access` asks for one anyway)
// keeps an access token that stops working after 8 hours and a refresh token that stops working
// after 6 months unused; GitHub rotates both on every refresh. This module renews the pair a few
// minutes before the access token runs out, so publishing keeps working without the writer
// reconnecting, and forgets the connection when GitHub refuses the refresh token. A token GitHub
// said never expires (no expires_in) is used as it is.
import { eq } from "drizzle-orm";
import { githubConnections } from "../../../infra/db/schema";
import type { Db } from "../db";
import { type GithubApp, type GithubGrant, type GithubUrls, refreshAccessToken } from "./client";
import { openToken, sealToken } from "./crypto";

/** A token is renewed this long before it expires, so no request starts with a token that is about
 * to stop working (an access token lasts 8 hours, so this costs one refresh in that window). */
export const EXPIRY_BUFFER_MS = 5 * 60 * 1000;

export type OpenResult =
  { ok: true; token: string } | { ok: false; reason: "not_connected" | "github_failed" };

/** Opens the connection's access token, refreshing the pair first when it is close to expiring.
 * The refreshed tokens are sealed and stored, so the next use finds a current pair. */
export async function validGithubToken(
  db: Db,
  key: CryptoKey,
  app: GithubApp,
  urls: GithubUrls,
  userId: string,
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
): Promise<OpenResult> {
  const [row] = await db
    .select({
      sealed: githubConnections.tokenSealed,
      refreshSealed: githubConnections.refreshTokenSealed,
      expiresAt: githubConnections.tokenExpiresAt,
      refreshExpiresAt: githubConnections.refreshTokenExpiresAt,
    })
    .from(githubConnections)
    .where(eq(githubConnections.userId, userId));
  if (!row) return { ok: false, reason: "not_connected" };

  const token = await openToken(key, row.sealed, userId);
  if (!token) return { ok: false, reason: "not_connected" }; // the key changed: connect again
  // Nothing to renew while GitHub said the token never expires, or it is still good for a while.
  if (row.expiresAt === null || row.expiresAt - now > EXPIRY_BUFFER_MS) return { ok: true, token };

  const refresh = row.refreshSealed ? await openToken(key, row.refreshSealed, userId) : null;
  if (
    !refresh || // connected before refresh tokens existed, or the key changed
    (row.refreshExpiresAt !== null && row.refreshExpiresAt - now <= EXPIRY_BUFFER_MS)
  ) {
    await forget(db, userId);
    return { ok: false, reason: "not_connected" };
  }

  const renewed = await refreshAccessToken(urls, app, refresh, fetchFn);
  if (!renewed.ok) {
    // GitHub refused the refresh token for good (expired, revoked): the writer connects again.
    if (renewed.rejected) await forget(db, userId);
    return { ok: false, reason: renewed.rejected ? "not_connected" : "github_failed" };
  }
  await store(db, key, userId, renewed.grant, now);
  return { ok: true, token: renewed.grant.token };
}

/** Drops the row: the writer is asked to connect again, as when GitHub answers 401. */
const forget = (db: Db, userId: string) =>
  db.delete(githubConnections).where(eq(githubConnections.userId, userId));

/** Keeps the rotated pair (the scopes, which a refresh answer does not repeat, stay). The old
 * refresh token is kept when GitHub did not send a new one. */
async function store(db: Db, key: CryptoKey, userId: string, grant: GithubGrant, now: number) {
  const [row] = await db
    .select({ refreshSealed: githubConnections.refreshTokenSealed })
    .from(githubConnections)
    .where(eq(githubConnections.userId, userId));
  const refreshSealed = grant.refreshToken
    ? await sealToken(key, grant.refreshToken, userId)
    : (row?.refreshSealed ?? null);
  await db
    .update(githubConnections)
    .set({
      tokenSealed: await sealToken(key, grant.token, userId),
      refreshTokenSealed: refreshSealed,
      tokenExpiresAt: grant.expiresIn !== undefined ? now + grant.expiresIn * 1000 : null,
      refreshTokenExpiresAt:
        grant.refreshExpiresIn !== undefined ? now + grant.refreshExpiresIn * 1000 : null,
      updatedAt: now,
    })
    .where(eq(githubConnections.userId, userId));
}
