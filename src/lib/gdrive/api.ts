// Browser side of /api/gdrive/*. All Drive API calls go through mdstudio's server; the browser
// never holds a Drive access token.
import { HttpError, call } from "@/lib/sync/api";
import type { DriveErrorCode } from "./protocol";
import { DriveError } from "./protocol";
import type { GDriveFile, GDriveStatus, ImportResult, UploadResult } from "./protocol";

// Re-exported so consumers can import types from one place.
export type { DriveErrorCode, GDriveFile, GDriveStatus, ImportResult, UploadResult };

const CODES = [
  "drive_not_connected",
  "drive_quota",
  "drive_not_found",
  "drive_name_collision",
  "drive_failed",
] as const;

async function send<T>(path: string, init?: RequestInit) {
  try {
    return await call<T>(path, init);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    if (error.status === 429) throw new DriveError("too_many");
    const known = CODES.find((c) => c === error.code);
    const existingFile =
      known === "drive_name_collision" && error.body
        ? (error.body as { existingFile?: { id: string; name: string; webViewLink: string } })
            .existingFile
        : undefined;
    throw new DriveError(known ?? "failed", existingFile);
  }
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Where the browser goes to allow Drive access (it leaves the app and comes back to the editor). */
export const connectUrl = () => "/api/gdrive/connect";

const filePath = (fileId: string) => encodeURIComponent(fileId);

export const gdriveApi = {
  status: () => send<GDriveStatus>("/api/gdrive/connection"),
  disconnect: () => send<{ ok: true }>("/api/gdrive/disconnect", { method: "DELETE" }),
  destination: (documentId: string) =>
    send<{
      driveFileId: string;
      folderId: string;
      folderName: string;
      fileName: string;
      webViewLink: string;
    }>(`/api/gdrive/destination/${encodeURIComponent(documentId)}`),
  files: async (params?: {
    folderId?: string;
    pageToken?: string;
    pageSize?: number;
    q?: string;
    orderBy?: string;
  }) => {
    const search = new URLSearchParams();
    if (params?.folderId) search.set("folderId", params.folderId);
    if (params?.pageToken) search.set("pageToken", params.pageToken);
    if (params?.pageSize) search.set("pageSize", String(params.pageSize));
    if (params?.q) search.set("q", params.q);
    if (params?.orderBy) search.set("orderBy", params.orderBy);
    const path = `/api/gdrive/files${search.toString() ? `?${search}` : ""}`;
    return send<{ files: GDriveFile[]; nextPageToken?: string }>(path);
  },
  downloadFile: (fileId: string) =>
    send<{ text: string }>(`/api/gdrive/files/${filePath(fileId)}/download`).then((r) => r.text),
  importFiles: async (fileIds: string[]) =>
    (await send<{ results: ImportResult[] }>("/api/gdrive/import", json("POST", { fileIds })))
      .results,
  uploadFile: async (input: {
    documentId: string;
    content: string;
    folderId?: string;
    fileName?: string;
    overwriteFileId?: string;
  }) => (await send<{ result: UploadResult }>("/api/gdrive/upload", json("POST", input))).result,
  removeDestination: (documentId: string) =>
    send<{ ok: boolean; driveFileId?: string }>(
      `/api/gdrive/destination/${encodeURIComponent(documentId)}`,
      { method: "DELETE" },
    ),
};
