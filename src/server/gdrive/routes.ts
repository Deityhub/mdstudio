// HTTP side of the Google Drive connection: connect, callback, status, disconnect, the Drive
// file browser, multi-file import and save-to-Drive. Mirrors src/server/github/routes.ts.
//
// Drive-backed drafts are local-first: import creates a local IndexedDB draft (client-side) plus a
// `google_drive_destinations` row, but does NOT create a `documents` cloud row and does NOT consume
// a `cloud_docs` slot. The `documents` row is created only when the writer explicitly opts the
// draft into full cloud sync (via the normal sync push path, which enforces `cloud_docs`).
import type { Db } from "../db";
import { pkcePair, randomState } from "../auth/github";
import { withVerifiedUser } from "../auth/guard";
import {
  GD_CONNECT_COOKIE,
  gdConnectCookie,
  noStoreJson as json,
  readCookie,
  readJson,
  readToken,
  sameOrigin,
  tooManyResponse as tooMany,
} from "../auth/http";
import { hit } from "../auth/limits";
import { limitsFor } from "../limits/request";
import { userForToken } from "../auth/service";
import { getDb } from "../db";
import { getEnv, siteOrigin } from "../env";
import { getMailer } from "../mail";
import { importTokenKey, sealToken } from "../github/crypto";
import {
  refreshAccessToken,
  getFile,
  type GDriveApp,
  gdriveUrls,
  listFiles,
  downloadFile,
  createFile,
  updateFile,
} from "./client";
import { connectGdrive, connectionStatus, disconnectGdrive, gdriveToken } from "./connect";
import { and, eq } from "drizzle-orm";
import { googleDriveConnections, googleDriveDestinations } from "../../../infra/db/schema";

const HOUR = 3_600_000;
const MAX_IMPORT_FILES = 10;
const DEFAULT_MAX_IMPORT_BYTES = 2_097_152; // 2 MB
const MAX_GDRIVE_IMPORT_BYTES_ENV = "MAX_GDRIVE_IMPORT_BYTES";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";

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

const redirect = (to: string, ...cookies: string[]) => {
  const headers = new Headers({ location: to, "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
};
const protocol = (request: Request) => new URL(request.url).protocol;

/** Sends a signed-in, confirmed writer to Google to allow Drive access. */
export async function connectStartHandler(request: Request) {
  const back = (code: string) => redirect(`/editor?gdrive_error=${code}`);
  const cfg = await setup(request);
  if (!cfg) return back("drive_unavailable");
  const db = await getDb(request);
  const token = readToken(request);
  const session = token ? await userForToken(db, token) : null;
  if (!session) return back("signed_out");
  if (!session.user.emailVerified && (await getMailer(request)) !== null)
    return back("email_unverified");
  if (!(await hit(db, `gdconnect:${session.user.id}`, 20, HOUR)).allowed) return back("too_many");

  const { verifier, challenge } = await pkcePair();
  const state = randomState();
  const params = new URLSearchParams({
    client_id: cfg.app.clientId,
    redirect_uri: `${siteOrigin(request)}/api/gdrive/callback`,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    gdConnectCookie(`${state}.${verifier}`, protocol(request), 10 * 60 * 1000),
  );
}

/** Where Google sends the writer back to after allowing (or refusing) Drive access. */
export async function connectCallbackHandler(request: Request) {
  const clear = gdConnectCookie("", protocol(request), 0);
  const back = (code: string) => redirect(`/editor?gdrive_error=${code}`, clear);
  const cfg = await setup(request);
  const params = new URL(request.url).searchParams;
  const [state, verifier] = readCookie(request, GD_CONNECT_COOKIE)?.split(".") ?? [];
  const code = params.get("code");
  if (!cfg || !state || !verifier || params.get("state") !== state) return back("drive_failed");
  if (params.get("error") === "access_denied") return back("drive_denied");
  if (!code) return back("drive_failed");

  const db = await getDb(request);
  const token = readToken(request);
  const session = token ? await userForToken(db, token) : null;
  if (!session) return back("signed_out");
  const result = await connectGdrive(db, cfg.key, cfg.app, cfg.urls, session.user.id, {
    code,
    verifier,
    redirectUri: `${siteOrigin(request)}/api/gdrive/callback`,
  });
  return result.ok ? redirect("/editor?gdrive=connected", clear) : back(result.error);
}

export const statusHandler = async (request: Request) => {
  // Whether Drive is configured at all is public info; only the connection details (email,
  // drive user id) require a signed-in user. Returning availability without auth prevents
  // unsigned-in page loads from logging 401 console errors.
  const cfg = await setup(request);
  if (!cfg) return json({ available: false, connected: false });
  return withVerifiedUser(request, async (user, db) => {
    return json({
      available: true,
      ...(await connectionStatus(db, user.id)),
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

// ---- Drive file browser ----------------------------------------------------------------------

const TEXT_MIME = new Set([
  "text/markdown",
  "text/plain",
  "text/x-markdown",
  "application/markdown",
]);

function isImportable(file: { kind: string; mimeType: string; name: string }): boolean {
  if (file.kind === "folder") return false;
  if (TEXT_MIME.has(file.mimeType)) return true;
  return /\.md|\.markdown|\.txt$/i.test(file.name);
}

/** Calls a Drive API function with the account's token, refreshing once on failure. */
async function driveCall<T>(
  db: Db,
  cfg: { key: CryptoKey; userId: string; app: GDriveApp },
  fn: (accessToken: string) => Promise<T | null>,
): Promise<T | null> {
  const token = await gdriveToken(db, cfg.key, cfg.userId);
  if (!token) return null;
  let result = await fn(token.accessToken);
  if (result !== null) return result;
  // The call failed (possibly an expired access token): try refreshing once and retry.
  if (token.refreshToken) {
    const refreshed = await refreshAccessToken(cfg.app, token, fetch);
    if (refreshed) {
      await db
        .update(googleDriveConnections)
        .set({
          tokenSealed: await sealToken(cfg.key, JSON.stringify(refreshed), cfg.userId),
          updatedAt: Date.now(),
        })
        .where(eq(googleDriveConnections.userId, cfg.userId));
      result = await fn(refreshed.accessToken);
      if (result !== null) return result;
    }
  }
  return null;
}

export const filesHandler = (request: Request) =>
  withVerifiedUser(request, async (user, db) => {
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);
    const pageToken = new URL(request.url).searchParams.get("pageToken") ?? undefined;
    const pageSize = new URL(request.url).searchParams.get("pageSize");
    const q = new URL(request.url).searchParams.get("q") ?? undefined;
    const orderBy = new URL(request.url).searchParams.get("orderBy") ?? undefined;
    const listInput: {
      pageToken?: string;
      pageSize?: number;
      q?: string;
      orderBy: string;
    } = {
      orderBy: orderBy || "folder,name",
      ...(q && { q }),
    };
    if (pageToken) listInput.pageToken = pageToken;
    if (pageSize) listInput.pageSize = Number(pageSize);
    const r = await driveCall(db, { key: cfg.key, userId: user.id, app: cfg.app }, (accessToken) =>
      listFiles(accessToken, fetch, cfg.urls, listInput),
    );
    if (!r) return json({ error: "drive_failed" }, 502);
    return json({ files: r.files, nextPageToken: r.nextPageToken });
  });

export const filesDownloadHandler = (request: Request, fileId: string) =>
  withVerifiedUser(request, async (user, db) => {
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);
    const text = await driveCall(
      db,
      { key: cfg.key, userId: user.id, app: cfg.app },
      (accessToken) => downloadFile(accessToken, fileId, fetch, cfg.urls),
    );
    if (text === null) return json({ error: "drive_failed" }, 502);
    return json({ text });
  });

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
    if (!deleted) return json({ error: "not_found" }, 404);
    return json({ ok: true, driveFileId: deleted.driveFileId });
  });

// ---- Import ----------------------------------------------------------------------------------

export type ImportResult =
  | { fileId: string; ok: true; id: string; title: string; driveFileId: string }
  | { fileId: string; ok: false; error: string };

export const importHandler = (request: Request) =>
  withVerifiedUser(request, async (user, db) => {
    const cfg = await setup(request);
    if (!cfg) return json({ error: "feature_unavailable" }, 403);
    const limits = await limitsFor(request, db, user.id);
    const t = await hit(db, `gdriveimport:${user.id}`, limits.gdrive_imports_per_hour, HOUR);
    if (!t.allowed) return tooMany(t.retryAfter);
    const body = await readJson(request);
    const fileIds = Array.isArray(body?.["fileIds"]) ? (body["fileIds"] as string[]) : null;
    if (!fileIds || fileIds.length === 0 || fileIds.length > MAX_IMPORT_FILES)
      return json({ error: "invalid" }, 400);

    const now = Date.now();
    const maxBytesRaw = getEnv(request, MAX_GDRIVE_IMPORT_BYTES_ENV);
    const maxBytes = maxBytesRaw !== undefined ? Number(maxBytesRaw) : DEFAULT_MAX_IMPORT_BYTES;
    const results: ImportResult[] = [];
    for (const fileId of fileIds) {
      results.push(await importOne(db, cfg, user.id, fileId, maxBytes, now));
    }
    return json({ results });
  });

async function importOne(
  db: Db,
  cfg: { key: CryptoKey; urls: ReturnType<typeof gdriveUrls>; app: GDriveApp },
  userId: string,
  fileId: string,
  maxBytes: number,
  now: number,
): Promise<ImportResult> {
  if (!Number.isFinite(maxBytes) || maxBytes < 0)
    return { fileId, ok: false, error: "drive_failed" };

  const meta = await driveCall(db, { key: cfg.key, userId, app: cfg.app }, (accessToken) =>
    getFile(accessToken, fileId, fetch, cfg.urls),
  );
  if (!meta) return { fileId, ok: false, error: "drive_not_found" };
  if (!isImportable(meta)) return { fileId, ok: false, error: "not_importable" };

  const text = await driveCall(db, { key: cfg.key, userId, app: cfg.app }, (accessToken) =>
    downloadFile(accessToken, fileId, fetch, cfg.urls),
  );
  if (text === null) return { fileId, ok: false, error: "drive_failed" };
  const encoder = new TextEncoder();
  if (encoder.encode(text).length > maxBytes) return { fileId, ok: false, error: "too_large" };

  const id = crypto.randomUUID().slice(0, 8);
  const title = meta.name.replace(/\.(md|markdown|txt)$/i, "") || "Untitled";
  const parents = (meta as { parents?: string[] }).parents ?? [];
  const folderId = parents[0] ?? "root";
  let folderName = folderId === "root" ? "My Drive" : folderId;
  if (folderId !== "root") {
    const folderMeta = await driveCall(db, { key: cfg.key, userId, app: cfg.app }, (accessToken) =>
      getFile(accessToken, folderId, fetch, cfg.urls),
    );
    if (folderMeta) folderName = folderMeta.name;
  }
  const fileName = meta.name;
  const webViewLink = (meta as { webViewLink?: string }).webViewLink ?? "";

  await db
    .insert(googleDriveDestinations)
    .values({
      userId,
      documentId: id,
      driveFileId: fileId,
      folderId,
      folderName,
      fileName,
      webViewLink,
      savedAt: now,
    })
    .onConflictDoUpdate({
      target: [googleDriveDestinations.documentId, googleDriveDestinations.userId],
      set: { driveFileId: fileId, folderId, folderName, fileName, webViewLink, savedAt: now },
    });

  return { fileId, ok: true, id, title, driveFileId: fileId };
}

// ---- Upload ----------------------------------------------------------------------------------

export type UploadResult = { driveFileId: string; webViewLink: string; fileName: string };

/** Escape a value embedded in a Google Drive API query string literal. */
function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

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
    const folderId =
      typeof body?.["folderId"] === "string" ? (body["folderId"] as string) : undefined;
    const fileName = typeof body?.["fileName"] === "string" ? (body["fileName"] as string) : null;
    const overwriteFileId =
      typeof body?.["overwriteFileId"] === "string"
        ? (body["overwriteFileId"] as string)
        : undefined;
    if (!documentId || content === null) return json({ error: "invalid" }, 400);

    const now = Date.now();

    // Explicit overwrite of an existing Drive file (user chose "overwrite" on name collision).
    if (overwriteFileId) {
      const overwriteFileName = fileName?.trim();
      if (!overwriteFileName) return json({ error: "invalid" }, 400);

      const updated = await driveCall(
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
      const folderNameForOverwrite = folderId === undefined ? "My Drive" : folderId;
      let resolvedFolderName = folderNameForOverwrite;
      if (folderId !== undefined) {
        const folderMeta = await driveCall(
          db,
          { key: cfg.key, userId: user.id, app: cfg.app },
          (accessToken) => getFile(accessToken, folderId, fetch, cfg.urls),
        );
        if (folderMeta) resolvedFolderName = folderMeta.name;
      }
      // Clear any other documents' references to this Drive file so they don't
      // silently overwrite it later without a name-collision prompt.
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
        resolvedFolderName,
        overwriteFileName,
        "",
        now,
        folderId,
      );
      return json({
        result: {
          driveFileId: overwriteFileId,
          webViewLink: "",
          fileName: overwriteFileName,
        },
      });
    }

    // If this draft already has a Drive destination (e.g. it was imported from Drive),
    // overwrite that file instead of creating a new one.
    const [dest] = await db
      .select()
      .from(googleDriveDestinations)
      .where(
        and(
          eq(googleDriveDestinations.documentId, documentId),
          eq(googleDriveDestinations.userId, user.id),
        ),
      );
    if (dest) {
      const destinationFileName = fileName?.trim() || dest.fileName;
      // If the user chose a different folder, move the file in Drive via addParents/removeParents.
      const newFolderId = folderId;
      const addParents =
        folderId !== undefined && folderId !== dest.folderId ? folderId : undefined;
      const removeParents =
        folderId === undefined || (folderId !== undefined && folderId !== dest.folderId)
          ? dest.folderId
          : undefined;
      const updated = await driveCall(
        db,
        { key: cfg.key, userId: user.id, app: cfg.app },
        (accessToken) =>
          updateFile(
            accessToken,
            dest.driveFileId,
            fetch,
            cfg.urls,
            content,
            addParents,
            removeParents,
            destinationFileName,
          ),
      );
      if (!updated) return json({ error: "drive_failed" }, 502);
      let newFolderName = dest.folderName;
      if (newFolderId !== dest.folderId) {
        newFolderName = newFolderId === undefined ? "My Drive" : newFolderId;
        if (newFolderId !== undefined) {
          const folderMeta = await driveCall(
            db,
            { key: cfg.key, userId: user.id, app: cfg.app },
            (accessToken) => getFile(accessToken, newFolderId, fetch, cfg.urls),
          );
          if (folderMeta) newFolderName = folderMeta.name;
        }
      }
      await upsertDestination(
        db,
        cfg,
        user.id,
        documentId,
        dest.driveFileId,
        newFolderName,
        destinationFileName,
        dest.webViewLink,
        now,
        newFolderId,
      );
      return json({
        result: {
          driveFileId: dest.driveFileId,
          webViewLink: dest.webViewLink,
          fileName: destinationFileName,
        },
      });
    }

    // New save into a chosen folder: check for a name collision first.
    if (!fileName) return json({ error: "no_destination" }, 409);

    // Look up the actual folder name for the destination record.
    let folderNameForNew = folderId === undefined ? "My Drive" : folderId;
    if (folderId !== undefined) {
      const folderMeta = await driveCall(
        db,
        { key: cfg.key, userId: user.id, app: cfg.app },
        (accessToken) => getFile(accessToken, folderId, fetch, cfg.urls),
      );
      if (folderMeta) folderNameForNew = folderMeta.name;
    }

    const existing = await driveCall(
      db,
      { key: cfg.key, userId: user.id, app: cfg.app },
      (accessToken) =>
        listFiles(accessToken, fetch, cfg.urls, {
          ...(folderId !== undefined ? { folderId } : {}),
          q: `'${escapeDriveQueryValue(folderId ?? "root")}' in parents and name = '${escapeDriveQueryValue(fileName)}' and trashed = false`,
        }),
    );
    const collision = existing?.files?.find((f) => f.name === fileName);
    if (collision) {
      return json(
        {
          error: "drive_name_collision",
          existingFile: {
            id: collision.id,
            name: collision.name,
            webViewLink: collision.webViewLink ?? "",
          },
        },
        409,
      );
    }
    const created = await driveCall(
      db,
      { key: cfg.key, userId: user.id, app: cfg.app },
      (accessToken) =>
        createFile(accessToken, fetch, cfg.urls, {
          ...(folderId !== undefined ? { folderId } : {}),
          name: fileName,
          body: content,
        }),
    );
    if (!created) return json({ error: "drive_failed" }, 502);
    await upsertDestination(
      db,
      cfg,
      user.id,
      documentId,
      created.id,
      folderNameForNew,
      fileName,
      created.webViewLink,
      now,
      folderId,
    );
    return json({
      result: { driveFileId: created.id, webViewLink: created.webViewLink, fileName },
    });
  });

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
