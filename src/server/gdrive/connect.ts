// A writer's Google Drive connection, independent of HTTP. Signing in with Google
// (../auth/google.ts) asks for no Drive access and keeps no token. Connecting is a separate,
// explicit step that asks for Drive scopes and stores a sealed refresh/access token bound to the
// account id (AES-GCM), so saving to Drive can use it later.
import { eq } from "drizzle-orm";
import { googleDriveConnections } from "../../../infra/db/schema";
import type { Db } from "../db";
import { driveAbout, exchangeCode, type GDriveApp, type GDriveUrls } from "./client";
import { openToken, sealToken } from "../github/crypto";
import { toast } from "sonner";

export type TUnsealedToken = { refreshToken: string };

/** Scopes Google must grant for mdstudio: drive.file lets the app read/write files it creates
 * and files the user explicitly picks via the Google Picker. It does not give access to
 * arbitrary user folders — those require the user to pick them in the Picker. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export async function connectGdrive(
  db: Db,
  key: CryptoKey,
  app: GDriveApp,
  urls: GDriveUrls,
  userId: string,
  input: { code: string; verifier?: string; redirectUri: string },
  fetchFn: typeof fetch = fetch,
  now = Date.now(),
): Promise<
  | { ok: true; email: string; driveUserId: string; scope: string }
  | { ok: false; error: "drive_failed" }
> {
  const grant = await exchangeCode(app, input, fetchFn);
  if (!grant) return { ok: false, error: "drive_failed" };
  const who = await driveAbout(grant.token.accessToken, fetchFn, urls);
  if (!who) return { ok: false, error: "drive_failed" };

  const row = {
    driveUserId: who.id,
    email: who.email,
    scope: grant.scope,
    tokenSealed: await sealToken(
      key,
      JSON.stringify({ refreshToken: grant.token.refreshToken }),
      userId,
    ),
    updatedAt: now,
  };
  await db
    .insert(googleDriveConnections)
    .values({ userId, createdAt: now, ...row })
    .onConflictDoUpdate({ target: googleDriveConnections.userId, set: row });

  return { ok: true, email: who.email, driveUserId: who.id, scope: grant.scope };
}

export type ConnectionStatus =
  { connected: false } | { connected: true; email: string; driveUserId: string };

export async function connectionStatus(db: Db, userId: string): Promise<ConnectionStatus> {
  const [row] = await db
    .select({
      email: googleDriveConnections.email,
      driveUserId: googleDriveConnections.driveUserId,
    })
    .from(googleDriveConnections)
    .where(eq(googleDriveConnections.userId, userId));
  if (!row) return { connected: false };
  return { connected: true, email: row.email, driveUserId: row.driveUserId };
}

/** The account's Drive token, or null when not connected or when it cannot be opened (the key changed). */
export async function gdriveToken(
  db: Db,
  key: CryptoKey,
  userId: string,
): Promise<TUnsealedToken | null> {
  const [row] = await db
    .select({ sealed: googleDriveConnections.tokenSealed })
    .from(googleDriveConnections)
    .where(eq(googleDriveConnections.userId, userId));
  if (!row) return null;
  const sealed = await openToken(key, row.sealed, userId);
  if (!sealed) return null;
  try {
    return JSON.parse(sealed) as TUnsealedToken;
  } catch {
    return null;
  }
}

/** Revokes the token at Google (best effort) and forgets it. False when nothing was connected. */
export async function disconnectGdrive(
  db: Db,
  key: CryptoKey,
  app: GDriveApp,
  userId: string,
  fetchFn: typeof fetch = fetch,
) {
  const token = await gdriveToken(db, key, userId);
  if (token) {
    try {
      await fetchFn("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: token.refreshToken }),
      });
    } catch {
      toast.error(
        "Couldn't revoke Google Drive access. You can revoke it manually in your Google Account settings.",
      );
    }
  }
  const gone = await db
    .delete(googleDriveConnections)
    .where(eq(googleDriveConnections.userId, userId))
    .returning({ id: googleDriveConnections.userId });
  return gone.length > 0;
}
