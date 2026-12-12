import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { DriveError } from "@/lib/gdrive/protocol";

const destinationMock = vi.fn();
const uploadMock = vi.fn();
const recordDestinationMock = vi.fn();
const configurePickerMock = vi.fn();
const getPickerAccessTokenMock = vi.fn();
const openPickerMock = vi.fn();
const createFileMock = vi.fn();
const getApiKeyMock = vi.fn(() => "api-key");
const getClientIdMock = vi.fn(() => "client-id");

vi.mock("@/lib/gdrive/api", () => ({
  gdriveApi: {
    destination: destinationMock,
    upload: uploadMock,
    recordDestination: recordDestinationMock,
  },
  configurePicker: configurePickerMock,
}));
vi.mock("@/lib/gdrive/picker", () => ({
  openPicker: openPickerMock,
  getApiKey: getApiKeyMock,
  getClientId: getClientIdMock,
  getPickerAccessToken: getPickerAccessTokenMock,
}));
vi.mock("@/lib/gdrive/driveBrowser", () => ({
  createFile: createFileMock,
}));

const { saveDraftToDrive } = await import("@/lib/gdrive/saveFlow");

const baseOptions = {
  documentId: "doc-1",
  content: "# Draft",
  defaultFileName: "draft.md",
};

const destinationResult = {
  driveFileId: "file-123",
  folderId: "folder-456",
  folderName: "Notes",
  fileName: "draft.md",
  webViewLink: "https://drive.google.com/file/d/file-123",
};

beforeEach(() => {
  vi.clearAllMocks();
  getApiKeyMock.mockReturnValue("api-key");
  getClientIdMock.mockReturnValue("client-id");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("saveDraftToDrive", () => {
  it("overwrites the linked Drive file without opening the picker", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockResolvedValue(destinationResult);
    uploadMock.mockResolvedValue({
      result: {
        driveFileId: "file-123",
        fileName: "draft.md",
        webViewLink: "https://drive.google.com/file/d/file-123",
      },
    });

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(destinationMock).toHaveBeenCalledWith("doc-1");
    expect(uploadMock).toHaveBeenCalledWith({
      documentId: "doc-1",
      content: "# Draft",
      fileName: "draft.md",
      overwriteFileId: "file-123",
    });
    expect(getPickerAccessTokenMock).not.toHaveBeenCalled();
    expect(openPickerMock).not.toHaveBeenCalled();
    expect(createFileMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      driveFileId: "file-123",
      folderId: "folder-456",
      folderName: "Notes",
      fileName: "draft.md",
      webViewLink: "https://drive.google.com/file/d/file-123",
    });
    expect(onSaveSuccess).toHaveBeenCalledWith({
      driveFileId: "file-123",
      folderId: "folder-456",
      folderName: "Notes",
      fileName: "draft.md",
      webViewLink: "https://drive.google.com/file/d/file-123",
    });
    expect(onSaveError).not.toHaveBeenCalled();
  });

  it("fresh draft: picks folder via picker, creates file, records destination", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");

    // openPicker invokes the onPicked callback when the user picks a folder.
    openPickerMock.mockImplementation(async (_options, _token, onPicked) => {
      await onPicked({
        files: [],
        folders: [{ id: "folder-789", name: "My Folder" }],
        token: "picker-token",
      });
      return Promise.resolve();
    });
    createFileMock.mockResolvedValue({
      driveFileId: "file-new",
      webViewLink: "https://drive.google.com/file/d/file-new",
      fileName: "draft.md",
    });
    recordDestinationMock.mockResolvedValue({
      ok: true,
      folderId: "folder-789",
      folderName: "My Folder",
    });

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(getPickerAccessTokenMock).toHaveBeenCalled();
    expect(openPickerMock).toHaveBeenCalledWith(
      { selectFolders: true },
      "picker-token",
      expect.any(Function),
    );
    expect(createFileMock).toHaveBeenCalledWith(
      { folderId: "folder-789", name: "draft.md", body: "# Draft" },
      "picker-token",
    );
    expect(recordDestinationMock).toHaveBeenCalledWith({
      documentId: "doc-1",
      driveFileId: "file-new",
      folderId: "folder-789",
      folderName: "My Folder",
      fileName: "draft.md",
      webViewLink: "https://drive.google.com/file/d/file-new",
    });
    expect(result).toEqual({
      driveFileId: "file-new",
      folderId: "folder-789",
      folderName: "My Folder",
      fileName: "draft.md",
      webViewLink: "https://drive.google.com/file/d/file-new",
    });
    expect(onSaveSuccess).toHaveBeenCalledWith({
      driveFileId: "file-new",
      folderId: "folder-789",
      folderName: "My Folder",
      fileName: "draft.md",
      webViewLink: "https://drive.google.com/file/d/file-new",
    });
    expect(onSaveError).not.toHaveBeenCalled();
  });

  it("routes non-404 destination errors to onSaveError instead of throwing", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new Error("network down"));

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(destinationMock).toHaveBeenCalledWith("doc-1");
    expect(result).toBeUndefined();
    expect(getPickerAccessTokenMock).not.toHaveBeenCalled();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(onSaveError).toHaveBeenCalledWith(expect.objectContaining({ message: "network down" }));
  });

  it("does not call any callback when the picker resolves without calling onPicked", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");
    openPickerMock.mockResolvedValue(undefined);

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(openPickerMock).toHaveBeenCalled();
    expect(createFileMock).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).not.toHaveBeenCalled();
  });

  it("calls onSaveError with picker_cancelled when no folder is picked", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");
    openPickerMock.mockImplementation(async (_options, _token, onPicked) => {
      await onPicked([], [], "picker-token");
      return Promise.resolve();
    });

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(openPickerMock).toHaveBeenCalled();
    expect(createFileMock).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(onSaveError).toHaveBeenCalledWith(expect.objectContaining({ code: "picker_cancelled" }));
  });

  it("calls onSaveError with drive_not_connected when there is no picker token", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue(null);

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(result).toBeUndefined();
    expect(openPickerMock).not.toHaveBeenCalled();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(onSaveError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "drive_not_connected" }),
    );
  });

  it("calls onSaveError with drive_failed when createFile returns null", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");
    openPickerMock.mockImplementation(async (_options, _token, onPicked) => {
      await onPicked({
        files: [],
        folders: [{ id: "folder-789", name: "My Folder" }],
        token: "picker-token",
      });
      return Promise.resolve();
    });
    createFileMock.mockResolvedValue(null);

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(createFileMock).toHaveBeenCalledWith(
      { folderId: "folder-789", name: "draft.md", body: "# Draft" },
      "picker-token",
    );
    expect(recordDestinationMock).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(onSaveError).toHaveBeenCalledWith(expect.objectContaining({ code: "drive_failed" }));
  });

  it("configures the picker only when api key or client id is missing", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");
    openPickerMock.mockImplementation(async (_options, _token, onPicked) => {
      await onPicked({
        files: [],
        folders: [{ id: "folder-789", name: "My Folder" }],
        token: "picker-token",
      });
      return Promise.resolve();
    });
    createFileMock.mockResolvedValue({
      driveFileId: "file-new",
      webViewLink: "https://drive.google.com/file/d/file-new",
      fileName: "draft.md",
    });
    recordDestinationMock.mockResolvedValue({ ok: true });
    getApiKeyMock.mockReturnValue(null as unknown as string);

    await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });
    expect(configurePickerMock).toHaveBeenCalledTimes(1);
  });

  it("calls onSaveError and does not record destination when createFile fails", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");
    openPickerMock.mockImplementation(async (_options, _token, onPicked) => {
      await onPicked({
        files: [],
        folders: [{ id: "folder-789", name: "My Folder" }],
        token: "picker-token",
      });
      return Promise.resolve();
    });
    createFileMock.mockRejectedValue(new Error("upload failed"));

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(result).toBeUndefined();
    expect(recordDestinationMock).not.toHaveBeenCalled();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(onSaveError).toHaveBeenCalledWith(expect.objectContaining({ message: "upload failed" }));
  });

  it("calls onSaveError with picker_cancelled when onPicked throws picker_cancelled", async () => {
    const onSaveSuccess = vi.fn();
    const onSaveError = vi.fn();
    destinationMock.mockRejectedValue(new DriveError("drive_not_found", undefined, "not found"));
    getPickerAccessTokenMock.mockResolvedValue("picker-token");
    openPickerMock.mockImplementation(async (_options, _token, onPicked) => {
      await onPicked({
        files: [],
        folders: [],
        token: "picker-token",
      });
      return Promise.resolve();
    });

    const result = await saveDraftToDrive({ ...baseOptions, onSaveSuccess, onSaveError });

    expect(result).toBeUndefined();
    expect(recordDestinationMock).not.toHaveBeenCalled();
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(onSaveError).toHaveBeenCalledWith(expect.objectContaining({ code: "picker_cancelled" }));
  });
});
