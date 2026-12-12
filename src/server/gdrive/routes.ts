// HTTP side of the Google Drive connection: connect, token minting, status, disconnect,
// destination lookup/removal, and upload overwrite (save again for app-created files).
//
// With drive.file scope, mdstudio's server token only accesses files mdstudio created.
// Picker-selected files are accessed directly by the browser via www.googleapis.com.
// Flow C (Drive file browser) and Flow A server-side import are removed for M1:
//   - Import uses the Google Picker (client-side)
//   - Save uses the Google Picker (client-side) to pick a folder, then uploads directly
//   - "Save again" overwrites app-created files via the server's sealed drive.file token
//
// Connect flow (client-initiated):
//   1. Client calls google.accounts.oauth2.initCodeClient() → requestCode()
//   2. Google consent popup returns authorization code to client callback
//   3. Client POSTs { code } to /api/gdrive/connect
//   4. Server exchanges code for tokens, seals them, binds to userId
//
// Token minting:
//   Client GET /api/gdrive/token → server uses sealed refresh token to mint
//   a fresh access token, returns it to the client for the Picker.
import type { Db } from "../db";
import { withVerifiedUser } from "../auth/guard";
import {
  noStoreJson as json,
  readJson,
  sameOrigin,
  tooManyResponse as tooMany,
} from "../auth/http";
import { hit } from "../auth/limits";
import { limitsFor } from "../limits/request";
import { getEnv, siteOrigin } from "../env";
import { importTokenKey } from "../github/crypto";
import { refreshAccessToken, getFile, updateFile, type GDriveApp, gdriveUrls } from "./client";
import { connectGdrive, connectionStatus, disconnectGdrive, gdriveToken } from "./connect";
import { and, eq } from "drizzle-orm";
import { googleDriveDestinations } from "../../../infra/db/schema";
import { DEFAULT_FOLDER_NAME } from "@/lib/gdrive/api";

const HOUR = 3_600_000;

/** The OAuth app and the key that seals tokens; null unless this server has Drive configured. */
async function setup(request: Request) {
  const clientId = getEnv(request, "GDRIVE_CLIENT_ID");
  const clientSecret = getEnv(request, "GDRIVE_CLIENT_SECRET");
  const key = await importTokenKey(getEnv(request, "GDRIVE_TOKEN_KEY"));
  if (!clientId || !clientSecret || !key) return null;
  const app: GDriveApp = { clientId, clientSecret };
  return { app, key, urls: gdriveUrls(request) };
}

/** Whether Drive connect is configured on this server. */
export const driveAvailable = async (request: Request) => (await setup(request)) !== null;

export async function connectHandler(request: Request) {
  return withVerifiedUser(request, async (user, db) => {
    const back = (code: string) => {
      const url = new URL(`/editor?gdrive_error=${code}`, siteOrigin(request));
      return new Response(null, {
        status: 302,
        headers: { location: url.href, "cache-control": "no-store" },
      });
    };

    const cfg = await setup(request);
    if (!cfg) return back("drive_unavailable");

    if (!(await hit(db, `gdconnect:${user.id}`, 20, HOUR)).allowed) return back("too_many");

    const body = await readJson(request);
    const code = typeof body?.["code"] === "string" ? (body["code"] as string) : null;
    if (!code) {
      return back("drive_failed");
    }

    const result = await connectGdrive(db, cfg.key, cfg.app, cfg.urls, user.id, {
      code,
      redirectUri: `postmessage`, // 'postmessage' is required for the GIS Popup flow
    });
    return result.ok
      ? json({ ok: true, email: result.email, driveUserId: result.driveUserId })
      : back(result.error);
  });
}

/** Where Google sends the writer back to after allowing (or refusing) Drive access.
 * Kept as a 410 Gone — the client-initiated initCodeClient flow replaces the redirect. */
export async function connectCallbackHandler(_request: Request) {
  return new Response(JSON.stringify({ error: "feature_removed" }), {
    status: 410,
    headers: { "content-type": "application/json" },
  });
}

/** Mint a fresh access token for the client-side Picker using the sealed refresh token. */
export async function tokenHandler(request: Request) {
  return withVerifiedUser(request, async (user, db) => {
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);

    const token = await gdriveToken(db, cfg.key, user.id);
    if (!token || !token.refreshToken) {
      return json({ error: "drive_not_connected" }, 403);
    }

    const refreshed = await refreshAccessToken(cfg.app, token, fetch);
    if (!refreshed) return json({ error: "drive_failed" }, 502);

    return json({ accessToken: refreshed.accessToken, expiresIn: 3599 });
  });
}

export const statusHandler = async (request: Request) => {
  // Whether Drive is configured at all is public info; only the connection details (email,
  // drive user id) require a signed-in user. Returning availability without auth prevents
  // unsigned-in page loads from logging 401 console errors.
  const cfg = await setup(request);
  if (!cfg) return json({ available: false, connected: false });
  return withVerifiedUser(request, async (user, db) => {
    const status = await connectionStatus(db, user.id);
    return json({
      available: true,
      ...status,
      // Expose API key and client ID so the client-side Picker can authenticate directly
      // with Google (drive.file scope, token minted by this server).
      apiKey: getEnv(request, "GDRIVE_API_KEY") ?? undefined,
      clientId: cfg.app.clientId,
    });
  });
};

export const disconnectHandler = (request: Request) =>
  withVerifiedUser(request, async (user, db) => {
    if (!sameOrigin(request)) return json({ error: "forbidden" }, 403);
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);
    await disconnectGdrive(db, cfg.key, cfg.app, user.id);
    return json({ ok: true });
  });

// ---- Destination ------------------------------------------------------------------------------

export const destinationHandler = (request: Request, documentId: string) =>
  withVerifiedUser(request, async (user, db) => {
    const [dest] = await db
      .select({
        driveFileId: googleDriveDestinations.driveFileId,
        folderId: googleDriveDestinations.folderId,
        folderName: googleDriveDestinations.folderName,
        fileName: googleDriveDestinations.fileName,
        webViewLink: googleDriveDestinations.webViewLink,
      })
      .from(googleDriveDestinations)
      .where(
        and(
          eq(googleDriveDestinations.documentId, documentId),
          eq(googleDriveDestinations.userId, user.id),
        ),
      );
    if (!dest) return json({ error: "not_found" }, 404);
    return json(dest);
  });

export const removeDestinationHandler = (request: Request, documentId: string) =>
  withVerifiedUser(request, async (user, db) => {
    const [deleted] = await db
      .delete(googleDriveDestinations)
      .where(
        and(
          eq(googleDriveDestinations.documentId, documentId),
          eq(googleDriveDestinations.userId, user.id),
        ),
      )
      .returning({ driveFileId: googleDriveDestinations.driveFileId });
    // Idempotent: deleting a destination that doesn't exist is still a success —
    // imported files may never have had a destination row.
    return json({ ok: true, driveFileId: deleted?.driveFileId ?? null });
  });

/** Check whether a Drive file has already been imported for this user.
 * Queries googleDriveDestinations for a matching driveFileId + userId.
 * Returns { conflict: false } if not found, or { conflict: true, existingDocumentId, existingFileName } if found.
 */
export const checkDestinationHandler = (request: Request) =>
  withVerifiedUser(request, async (user, db) => {
    const url = new URL(request.url);
    const driveFileId = url.searchParams.get("driveFileId");
    if (!driveFileId) return json({ error: "invalid" }, 400);

    const [dest] = await db
      .select({
        documentId: googleDriveDestinations.documentId,
        fileName: googleDriveDestinations.fileName,
      })
      .from(googleDriveDestinations)
      .where(
        and(
          eq(googleDriveDestinations.driveFileId, driveFileId),
          eq(googleDriveDestinations.userId, user.id),
        ),
      );

    if (!dest) return json({ conflict: false });
    return json({
      conflict: true,
      existingDocumentId: dest.documentId,
      existingFileName: dest.fileName,
    });
  });

/** Record a Drive destination for a document without uploading to Drive.
 * Used when a file is imported from Google Drive: links the local document to
 * the source Drive file so deleting the document cleans up its destination row.
 */
export const recordDestinationHandler = (request: Request, documentId: string) =>
  withVerifiedUser(request, async (user, db) => {
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);

    const body = await readJson(request);
    const driveFileId =
      typeof body?.["driveFileId"] === "string" ? (body["driveFileId"] as string) : null;
    const fileName = typeof body?.["fileName"] === "string" ? (body["fileName"] as string) : null;
    const folderId =
      typeof body?.["folderId"] === "string" ? (body["folderId"] as string) : undefined;
    const folderName =
      typeof body?.["folderName"] === "string"
        ? (body["folderName"] as string)
        : DEFAULT_FOLDER_NAME;
    const webViewLink =
      typeof body?.["webViewLink"] === "string" ? (body["webViewLink"] as string) : "";

    if (!driveFileId || !fileName) return json({ error: "invalid" }, 400);

    await upsertDestination(
      db,
      { key: cfg.key },
      user.id,
      documentId,
      driveFileId,
      folderName,
      fileName,
      webViewLink,
      Date.now(),
      folderId,
    );
    return json({ ok: true });
  });

// ---- Upload (save again / overwrite app-created file) -----------------------------------------

export type UploadResult = { driveFileId: string; webViewLink: string; fileName: string };

/** Overwrite an app-created Drive file's content. Used for "Save again" and for recording
 * a destination after the browser creates a new file via the Picker. */
export const uploadHandler = (request: Request) =>
  withVerifiedUser(request, async (user, db) => {
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);
    const limits = await limitsFor(request, db, user.id);
    const t = await hit(db, `gdriveupload:${user.id}`, limits.gdrive_uploads_per_hour, HOUR);
    if (!t.allowed) return tooMany(t.retryAfter);
    const body = await readJson(request);
    const documentId =
      typeof body?.["documentId"] === "string" ? (body["documentId"] as string) : null;
    const content = typeof body?.["content"] === "string" ? (body["content"] as string) : null;
    const fileName = typeof body?.["fileName"] === "string" ? (body["fileName"] as string) : null;
    const overwriteFileId =
      typeof body?.["overwriteFileId"] === "string"
        ? (body["overwriteFileId"] as string)
        : undefined;
    if (!documentId || content === null || !overwriteFileId) return json({ error: "invalid" }, 400);

    const now = Date.now();

    const overwriteFileName = fileName?.trim();
    if (!overwriteFileName) return json({ error: "invalid" }, 400);

    const updated = await driveCallWithRefresh(
      db,
      { key: cfg.key, userId: user.id, app: cfg.app },
      (accessToken) =>
        updateFile(
          accessToken,
          overwriteFileId,
          fetch,
          cfg.urls,
          content,
          undefined,
          undefined,
          overwriteFileName,
        ),
    );
    if (!updated) return json({ error: "drive_failed" }, 502);

    // Fetch updated file metadata to get the webViewLink
    const fileMeta = await driveCallWithRefresh(
      db,
      { key: cfg.key, userId: user.id, app: cfg.app },
      (accessToken) => getFile(accessToken, overwriteFileId, fetch, cfg.urls),
    );

    const parent = fileMeta?.parents?.[0];

    // Look up folder name if a folder id is provided
    const folderId = typeof body?.["folderId"] === "string" ? (body["folderId"] as string) : parent;

    // Clear any other documents' references to this Drive file.
    await db
      .delete(googleDriveDestinations)
      .where(
        and(
          eq(googleDriveDestinations.driveFileId, overwriteFileId),
          eq(googleDriveDestinations.userId, user.id),
        ),
      );
    await upsertDestination(
      db,
      cfg,
      user.id,
      documentId,
      overwriteFileId,
      DEFAULT_FOLDER_NAME, // for now the scope doesn't allow us fetching the folder name
      overwriteFileName,
      fileMeta?.webViewLink ?? "",
      now,
      folderId,
    );
    return json({
      result: {
        driveFileId: overwriteFileId,
        webViewLink: fileMeta?.webViewLink ?? "",
        fileName: overwriteFileName,
      },
    });
  });

/** Calls a Drive API function with a freshly minted access token.
 *
 * The sealed token only contains a refresh token (access tokens are short-lived
 * and minted on demand), so we always refresh first.
 */
async function driveCallWithRefresh<T>(
  db: Db,
  cfg: { key: CryptoKey; userId: string; app: GDriveApp },
  fn: (accessToken: string) => Promise<T | null>,
): Promise<T | null> {
  const token = await gdriveToken(db, cfg.key, cfg.userId);
  if (!token || !token.refreshToken) return null;
  const refreshed = await refreshAccessToken(cfg.app, token, fetch);
  if (!refreshed) return null;
  return await fn(refreshed.accessToken);
}

async function upsertDestination(
  db: Db,
  cfg: { key: CryptoKey },
  userId: string,
  documentId: string,
  driveFileId: string,
  folderName: string,
  fileName: string,
  webViewLink: string,
  savedAt: number,
  folderId?: string,
) {
  await db
    .insert(googleDriveDestinations)
    .values({
      userId,
      documentId,
      driveFileId,
      folderId: folderId ?? "root",
      folderName,
      fileName,
      webViewLink,
      savedAt,
    })
    .onConflictDoUpdate({
      target: [googleDriveDestinations.documentId, googleDriveDestinations.userId],
      set: { driveFileId, folderId, folderName, fileName, webViewLink, savedAt },
    });
}
