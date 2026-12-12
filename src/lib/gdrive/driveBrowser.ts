// Browser-side Google Drive v3 API client.
//
// These calls go directly from the browser to www.googleapis.com (CORS-enabled),
// using an access token obtained from the Google Picker. The token lives in
// sessionStorage only — it is never sent to mdstudio's server.
//
// mdstudio's server-side `drive.file` OAuth token is used separately for
// app-created files (save again, overwrite). This client handles Picker-selected
// files and folders.

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

import { DriveError } from "./protocol";

export type DriveBrowserFile = {
  id: string;
  name: string;
  mimeType: string;
  size: string | undefined;
  modifiedTime: string | undefined;
  webViewLink: string | undefined;
};

export type DriveBrowserFolder = {
  id: string;
  name: string;
};

export type UploadResult = {
  driveFileId: string;
  webViewLink: string;
  fileName: string;
};

/** Download a Picker-selected file's text content (alt=media).
 *
 * Throws a DriveError with code "drive_not_connected" on 403/401 so callers
 * can detect an expired or revoked picker token and force re-authentication.
 */
export async function downloadFile(fileId: string, accessToken: string): Promise<string> {
  const res = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401 || res.status === 403) {
    throw new DriveError("drive_not_connected");
  }
  if (!res.ok) throw new DriveError("drive_failed");
  return res.text();
}

/** Get metadata for a Picker-selected file. */
export async function getFileMetadata(
  fileId: string,
  accessToken: string,
): Promise<DriveBrowserFile | null> {
  const res = await fetch(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink`,
    {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    },
  );
  if (!res.ok) return null;
  const f = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    modifiedTime?: string;
    webViewLink?: string;
  };
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    size: f.size,
    modifiedTime: f.modifiedTime,
    webViewLink: f.webViewLink,
  };
}

/** Create a new Markdown file in a Drive folder (Picker-selected folder). */
export async function createFile(
  input: {
    folderId?: string;
    name: string;
    body: string;
  },
  accessToken: string,
): Promise<UploadResult | null> {
  // Step 1: create the file metadata (name + parent folder).
  const meta = await fetch(`${DRIVE_API}/files`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: input.name,
      ...(input.folderId ? { parents: [input.folderId] } : {}),
    }),
  });
  if (!meta.ok) return null;
  const createdMeta = (await meta.json()) as { id?: unknown; webViewLink?: unknown };
  if (typeof createdMeta.id !== "string") return null;

  // Step 2: upload content via uploadType=media.
  const res = await fetch(
    `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(createdMeta.id)}?uploadType=media`,
    {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        "content-type": "text/markdown",
      },
      body: input.body,
    },
  );
  if (!res.ok) return null;
  const updated = (await res.json()) as { id?: unknown; webViewLink?: unknown };
  if (typeof updated.id !== "string") return null;
  return {
    driveFileId: updated.id as string,
    webViewLink: typeof updated.webViewLink === "string" ? updated.webViewLink : "",
    fileName: input.name,
  };
}

/** Overwrite a Picker-selected or app-created file's content. */
export async function updateFile(
  fileId: string,
  body: string,
  accessToken: string,
): Promise<{ id: string } | null> {
  const res = await fetch(
    `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media`,
    {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        "content-type": "text/markdown",
      },
      body,
    },
  );
  if (!res.ok) return null;
  const updated = (await res.json()) as { id?: unknown };
  if (typeof updated.id !== "string") return null;
  return { id: updated.id };
}

/** List app-created files in a folder (requires server-side drive.file token, called via server API). */
/** Note: browser cannot list arbitrary folders with drive.file scope. This is a stub for future use. */
export async function listAppFiles(
  _accessToken: string,
  _folderId?: string,
): Promise<{ files: DriveBrowserFile[]; nextPageToken: string | undefined } | null> {
  // With drive.file scope, files.list only returns app-created files.
  // This is intentionally limited; the server-side OAuth handles app-created file listing.
  return { files: [], nextPageToken: undefined };
}
