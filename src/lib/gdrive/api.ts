// Browser side of /api/gdrive/*. Server-side Drive OAuth (connect/disconnect/status/destination)
// still goes through mdstudio's server. Direct Drive API calls (import, save) use the Google
// Picker access token from the browser, never reaching mdstudio's server.
//
// With drive.file scope, mdstudio's server token only accesses files mdstudio created.
// Picker-selected files are accessed directly by the browser via www.googleapis.com.
import { HttpError, call } from "@/lib/sync/api";
import type { DriveErrorCode, GDriveStatus, UploadResult } from "./protocol";
import { DriveError } from "./protocol";
import { configure } from "./picker";

// Re-exported so consumers can import types from one place.
export type { DriveErrorCode, GDriveStatus };

export const DEFAULT_FOLDER_NAME = "mdstudio";

const CODES = [
  "drive_not_connected",
  "drive_quota",
  "drive_not_found",
  "drive_name_collision",
  "drive_failed",
  "too_many",
] as const;

async function send<T>(path: string, init?: RequestInit) {
  try {
    return await call<T>(path, init);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    if (error.status === 429) throw new DriveError("too_many");
    if (error.status === 404) throw new DriveError("drive_not_found");
    const known = CODES.find((c) => c === error.code);
    const existingFile =
      known === "drive_name_collision" && error.body
        ? (error.body as { existingFile?: { id: string; name: string; webViewLink: string } })
            .existingFile
        : undefined;
    throw new DriveError(known ?? "failed", existingFile);
  }
}

/** Where the browser goes to allow Drive access (server OAuth for drive.file scope). */
export const connectUrl = () => "/api/gdrive/connect";

/** Fetch the connection status and configure the Picker with API key + client ID if available. */
export const configurePicker = async (): Promise<GDriveStatus> => {
  const status = await send<GDriveStatus>("/api/gdrive/connection");
  if (status.apiKey && status.clientId) {
    configure({ apiKey: status.apiKey, clientId: status.clientId });
  }
  return status;
};

export const gdriveApi = {
  status: () => send<GDriveStatus>("/api/gdrive/connection"),
  /** Exchange an authorization code (from initCodeClient) for sealed server tokens. */
  connect: (code: string) =>
    send<{ ok: true; email: string; driveUserId: string }>("/api/gdrive/connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    }),
  /** Mint a fresh access token from the sealed refresh token. */
  mintToken: () => send<{ accessToken: string; expiresIn: number }>("/api/gdrive/token"),
  disconnect: () => send<{ ok: true }>("/api/gdrive/disconnect", { method: "DELETE" }),
  destination: (documentId: string) =>
    send<{
      driveFileId: string;
      folderId: string;
      folderName: string;
      fileName: string;
      webViewLink: string;
    }>(`/api/gdrive/destination/${encodeURIComponent(documentId)}`),
  removeDestination: (documentId: string) =>
    send<{ ok: boolean; driveFileId?: string }>(
      `/api/gdrive/destination/${encodeURIComponent(documentId)}`,
      { method: "DELETE" },
    ),
  /** Check whether a Drive file has already been imported for this user. */
  checkDestination: (driveFileId: string) =>
    send<
      { conflict: false } | { conflict: true; existingDocumentId: string; existingFileName: string }
    >(`/api/gdrive/destination/check?driveFileId=${encodeURIComponent(driveFileId)}`),
  /** Record a Drive destination for an imported document (links local doc to Drive file). */
  recordDestination: (input: {
    documentId: string;
    driveFileId: string;
    fileName: string;
    folderId?: string;
    folderName?: string;
    webViewLink?: string;
  }) =>
    send<{ ok: boolean }>(`/api/gdrive/destination/${encodeURIComponent(input.documentId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        driveFileId: input.driveFileId,
        fileName: input.fileName,
        folderId: input.folderId,
        folderName: input.folderName ?? DEFAULT_FOLDER_NAME,
        webViewLink: input.webViewLink ?? "",
      }),
    }),
  /** Overwrite an app-created Drive file ("save again") via the server-sealed token. */
  upload: (input: {
    documentId: string;
    content: string;
    fileName: string;
    overwriteFileId: string;
  }) =>
    send<{ result: UploadResult }>("/api/gdrive/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
};
