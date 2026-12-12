import { openPicker, getApiKey, getClientId, getPickerAccessToken } from "@/lib/gdrive/picker";
import { createFile as createDriveFile } from "@/lib/gdrive/driveBrowser";
import { configurePicker, gdriveApi } from "@/lib/gdrive/api";
import { DriveError } from "@/lib/gdrive/protocol";

export type SaveDraftToDriveOptions = {
  /** Draft being saved. */
  documentId: string;
  /** Current Markdown content of the draft. */
  content: string;
  /** Fallback file name when there is no known destination. */
  defaultFileName: string;
  /** Called inside the picker callback (fresh save) or directly (linked overwrite) when the save succeeds. */
  onSaveSuccess?: (result: SaveDraftToDriveResult) => void;
  /** Called inside the picker callback (fresh save) or directly (linked overwrite) when the save fails. */
  onSaveError?: (error: unknown) => void;
  /** Called inside the picker callback (fresh save) when the user cancels the picker. */
  onCancel?: () => void;
};

/** Result of a successful save to Google Drive. */
export type SaveDraftToDriveResult = {
  driveFileId: string;
  folderId: string | null;
  folderName: string | null;
  fileName: string;
  webViewLink: string | null;
};

/**
 * Save a draft to Google Drive.
 *
 * Two paths:
 * - Linked draft (has destination): overwrite the same Drive file via the
 *   server-sealed token, no picker involved.
 * - Fresh draft: open the Google Drive Picker directly (no intermediate
 *   dialog), create the file in the user-picked folder, then record the
 *   destination linking the draft to the Drive file.
 */
export async function saveDraftToDrive(
  options: SaveDraftToDriveOptions,
): Promise<SaveDraftToDriveResult | void> {
  let destination: Awaited<ReturnType<typeof gdriveApi.destination>> | undefined;
  try {
    destination = await gdriveApi.destination(options.documentId);
  } catch (error) {
    // A 404 means this draft has never been linked to Drive: fall through to
    // the fresh-draft path (pick a folder, create the file, record it).
    if (!(error instanceof DriveError && error.code === "drive_not_found")) {
      return options.onSaveError?.(error);
    }
  }

  if (destination?.driveFileId) {
    try {
      return await saveAgain(options, destination);
    } catch (error) {
      return options.onSaveError?.(error);
    }
  }

  try {
    return await saveFresh(options);
  } catch (error) {
    return options.onSaveError?.(error);
  }
}

/**
 * Overwrite an already-linked Drive file. The server uses its sealed
 * refresh token, so no browser Picker token or folder re-pick is needed.
 */
async function saveAgain(
  options: SaveDraftToDriveOptions,
  destination: Awaited<ReturnType<typeof gdriveApi.destination>>,
): Promise<SaveDraftToDriveResult | void> {
  try {
    const updated = await gdriveApi.upload({
      documentId: options.documentId,
      content: options.content,
      fileName: options.defaultFileName,
      overwriteFileId: destination.driveFileId,
    });

    // Record the destination with the updated webViewLink (server now returns it)
    await gdriveApi.recordDestination({
      documentId: options.documentId,
      driveFileId: updated.result.driveFileId,
      folderId: destination.folderId ?? null,
      folderName: destination.folderName ?? null,
      fileName: updated.result.fileName,
      webViewLink: updated.result.webViewLink ?? undefined,
    });

    const result: SaveDraftToDriveResult = {
      driveFileId: updated.result.driveFileId,
      folderId: destination.folderId ?? null,
      folderName: destination.folderName ?? null,
      fileName: updated.result.fileName,
      webViewLink: updated.result.webViewLink ?? null,
    };
    options.onSaveSuccess?.(result);
    return result;
  } catch (error) {
    return options.onSaveError?.(error);
  }
}

/**
 * Save a fresh draft: open the Google Drive Picker to pick a folder, then
 * upload the file into that folder and record the destination.
 *
 * The picker is opened immediately (no intermediate dialog). The actual save
 * runs inside the picker's `onPicked` callback, which fires only after the
 * user picks a folder — so we never throw "no folder selected" just because
 * the picker dialog opened. Errors thrown inside the callback (upload
 * failures, no folder picked) reject the returned promise so callers can
 * surface them distinctly from picker cancellation.
 */
async function saveFresh(options: SaveDraftToDriveOptions): Promise<SaveDraftToDriveResult | void> {
  if (!getApiKey() || !getClientId()) await configurePicker();

  const token = await getPickerAccessToken();
  if (!token) {
    return options.onSaveError?.(
      new DriveError("drive_not_connected", undefined, "No Google Drive access token available."),
    );
  }

  let result: SaveDraftToDriveResult | undefined;

  await openPicker({ selectFolders: true }, token, async ({ folders, isCancelled }) => {
    if (isCancelled) {
      return options.onCancel?.();
    }

    const folder = folders?.[0];
    if (!folder) {
      return options.onSaveError?.(
        new DriveError("picker_cancelled", undefined, "No Drive folder was selected."),
      );
    }

    const created = await createDriveFile(
      { folderId: folder.id, name: options.defaultFileName, body: options.content },
      token,
    );
    if (!created) {
      return options.onSaveError?.(
        new DriveError("drive_failed", undefined, "Could not create the file on Google Drive."),
      );
    }

    await gdriveApi.recordDestination({
      documentId: options.documentId,
      driveFileId: created.driveFileId,
      folderId: folder.id,
      folderName: folder.name,
      fileName: created.fileName,
      webViewLink: created.webViewLink ?? undefined,
    });

    result = {
      driveFileId: created.driveFileId,
      folderId: folder.id,
      folderName: folder.name,
      fileName: created.fileName,
      webViewLink: created.webViewLink ?? null,
    };

    options.onSaveSuccess?.(result);
  });

  return result;
}
