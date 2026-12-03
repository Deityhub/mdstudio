// What the browser and the server agree on for Google Drive (see src/server/gdrive).
import { slugify } from "@/lib/markdown/markdown";

/** Max import file size and per-account hourly rate limits live on the server. */
export const MAX_IMPORT_FILES = 10;

export type GDriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size: string | undefined;
  modifiedTime: string | undefined;
  webViewLink: string | undefined;
  iconLink: string | undefined;
  kind: "file" | "folder";
  /** Parent folder ids, when requested via the `fields` parameter. */
  parents?: string[];
};

export type GDriveStatus = {
  /** Whether this server has Drive configured at all. */
  available: boolean;
  connected: boolean;
  email?: string;
  driveUserId?: string;
};

/** One Drive file's import result. */
export type ImportResult =
  | { fileId: string; ok: true; id: string; title: string; driveFileId: string }
  | { fileId: string; ok: false; error: string };

export type UploadResult = { driveFileId: string; webViewLink: string; fileName: string };

export type DriveDestination = {
  /** Drive file id of the last upload (files.update target on re-save). */
  driveFileId: string;
  folderId: string;
  folderName: string;
  fileName: string;
  webViewLink: string;
  savedAt: number;
};

/** Where a draft goes by default: its title as a file name. */
export const defaultFileName = (title: string) => `${slugify(title)}.md`;

/** What went wrong with a Drive request, in terms the dialog can explain. */
export type DriveErrorCode =
  | "drive_not_connected"
  | "drive_quota"
  | "drive_not_found"
  | "drive_name_collision"
  | "drive_failed"
  | "too_many"
  | "failed";

export class DriveError extends Error {
  constructor(
    readonly code: DriveErrorCode,
    readonly existingFile?: { id: string; name: string; webViewLink: string },
  ) {
    super(`Google Drive request failed (${code})`);
  }
}
