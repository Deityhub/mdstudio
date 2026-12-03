// Save a draft to a chosen Google Drive directory, or re-save to the remembered file.
import { Folder, ChevronRight, Save, Home } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { gdriveApi, type GDriveFile } from "@/lib/gdrive/api";
import { gdriveFileCache } from "@/lib/gdrive/fileCache";
import { DriveError } from "@/lib/gdrive/protocol";
import { toast } from "sonner";

const PAGE_SIZE = 50;

// Drive API query: folders only, not trashed.
const FOLDER_Q = "mimeType = 'application/vnd.google-apps.folder'";

/** User-facing message for a Drive error code. */
function driveErrorMessage(error: DriveError): string {
  switch (error.code) {
    case "too_many":
      return "Too many Drive requests. Try again in a little while.";
    case "drive_not_connected":
      return "Google Drive isn't connected.";
    case "drive_quota":
      return "Google Drive storage is full.";
    case "drive_not_found":
      return "File not found on Google Drive.";
    case "drive_failed":
      return "Google Drive request failed.";
    default:
      return "Save to Drive didn't complete.";
  }
}

export function DriveSaveDialog({
  open,
  onOpenChange,
  documentId,
  content,
  defaultFileName,
  onSaved,
  initialFolderId,
  initialFileName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
  content: string;
  defaultFileName: string;
  onSaved?: () => void;
  /** Pre-filled folder id when the draft was imported from Drive (no need to browse). */
  initialFolderId?: string;
  /** Pre-filled file name when the draft was imported from Drive. */
  initialFileName?: string;
}) {
  const [files, setFiles] = useState<GDriveFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string; name: string }[]>([]);
  const [currentFolder, setCurrentFolder] = useState<string | undefined>(undefined);
  const [currentFolderName, setCurrentFolderName] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState(defaultFileName);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const firstOpen = useRef(true);
  const hasKnownDestination = useRef(false);
  const filesRef = useRef<GDriveFile[]>([]);
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);
  const [collisionFile, setCollisionFile] = useState<{
    id: string;
    name: string;
    webViewLink: string;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const pageTokenRef = useRef<string | undefined>(undefined);
  const isFetchingRef = useRef(false);
  // The folder whose page token is currently in pageTokenRef.
  const activeFolderIdRef = useRef<string | undefined>(undefined);

  const listFolder = useCallback(
    async (folderId: string | undefined, pageToken?: string, append = false) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;

      if (!append) activeFolderIdRef.current = folderId;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setFiles([]);
      }

      try {
        const cacheKey = folderId ?? "root";
        const cached = gdriveFileCache.get(cacheKey);
        const baseFiles = append ? filesRef.current : (cached?.files ?? []);

        const q = folderId
          ? `'${folderId}' in parents and trashed = false and (${FOLDER_Q})`
          : `'root' in parents and trashed = false and (${FOLDER_Q})`;

        const listInput: { pageToken?: string; pageSize?: number; q?: string; orderBy: string } = {
          orderBy: "folder,name",
          pageSize: PAGE_SIZE,
          q,
        };
        if (pageToken) listInput.pageToken = pageToken;
        const r = await gdriveApi.files(listInput);

        const combinedRaw = append ? [...baseFiles, ...r.files] : r.files;
        gdriveFileCache.set(cacheKey, combinedRaw);

        setFiles(combinedRaw);
        setCurrentFolder(folderId);
        setCurrentFolderName(folderId === undefined ? "My Drive" : undefined);
        pageTokenRef.current = r.nextPageToken;
        setInitialLoadComplete(true);
      } catch {
        toast.error("Couldn't read Drive folder");
      } finally {
        isFetchingRef.current = false;
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [],
  );

  // Keep filesRef in sync so listFolder (which has stable deps) can read current files.
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    if (!open) {
      firstOpen.current = true;
      hasKnownDestination.current = false;
      setShowFolderPicker(false);
      setFiles([]);
      setBreadcrumbs([]);
      setCurrentFolder(undefined);
      setCurrentFolderName(undefined);
      pageTokenRef.current = undefined;
      activeFolderIdRef.current = undefined;
      setInitialLoadComplete(false);
      setFileName(defaultFileName);
      setCollisionFile(null);
      return;
    }
    if (firstOpen.current) {
      firstOpen.current = false;
      setFileName(initialFileName ?? defaultFileName);
    }

    // If a folder is pre-filled (from import), use it directly without browsing.
    if (initialFolderId) {
      setCurrentFolder(initialFolderId);
      activeFolderIdRef.current = initialFolderId;
      setCurrentFolderName(initialFolderId === "root" ? "My Drive" : undefined);
      setShowFolderPicker(false);
      hasKnownDestination.current = true;
      return;
    }

    // Try to fetch the existing destination for this document (e.g. imported from Drive).
    if (documentId) {
      gdriveApi
        .destination(documentId)
        .then((dest) => {
          setCurrentFolder(dest.folderId);
          activeFolderIdRef.current = dest.folderId;
          setCurrentFolderName(dest.folderName);
          setFileName(dest.fileName);
          setShowFolderPicker(false);
          hasKnownDestination.current = true;
        })
        .catch(() => {
          // No existing destination: show the folder picker.
          setShowFolderPicker(true);
          setCurrentFolder(undefined);
          setCurrentFolderName(undefined);
          hasKnownDestination.current = false;
          pageTokenRef.current = undefined;
          void listFolder(undefined);
        });
    } else {
      setShowFolderPicker(true);
      setCurrentFolder(undefined);
      setCurrentFolderName(undefined);
      hasKnownDestination.current = false;
      pageTokenRef.current = undefined;
      void listFolder(undefined);
    }
  }, [open, documentId, initialFolderId, initialFileName, defaultFileName]);

  const chooseDifferentLocation = () => {
    setShowFolderPicker(true);
    setCurrentFolder(undefined);
    setCurrentFolderName(undefined);
    pageTokenRef.current = undefined;
    void listFolder(undefined);
  };

  const selectRoot = () => {
    setCurrentFolder(undefined);
    setCurrentFolderName("My Drive");
    setBreadcrumbs([]);
    pageTokenRef.current = undefined;
    void listFolder(undefined);
  };

  const openFolder = async (file: GDriveFile) => {
    setBreadcrumbs((bs) => [...bs, { id: file.id, name: file.name }]);
    pageTokenRef.current = undefined;
    await listFolder(file.id);
  };

  const goBack = async () => {
    const next = breadcrumbs.slice(0, -1);
    setBreadcrumbs(next);
    pageTokenRef.current = undefined;
    await listFolder(next.at(-1)?.id);
  };

  const save = async () => {
    setSaving(true);
    try {
      const uploadInput: {
        documentId: string;
        content: string;
        folderId?: string;
        fileName: string;
        overwriteFileId?: string;
      } = {
        documentId,
        content,
        fileName,
      };
      if (currentFolder !== undefined) {
        uploadInput.folderId = currentFolder;
      }
      const created = await gdriveApi.uploadFile(uploadInput);
      toast.success(`Saved to Drive as “${created.fileName}”`);
      onOpenChange(false);
      onSaved?.();
    } catch (error) {
      if (
        error instanceof DriveError &&
        error.code === "drive_name_collision" &&
        error.existingFile
      ) {
        setCollisionFile(error.existingFile);
        return;
      }
      toast.error(
        error instanceof DriveError ? driveErrorMessage(error) : "Save to Drive didn't complete",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleOverwrite = async () => {
    if (!collisionFile) return;
    setSaving(true);
    try {
      const uploadInput: {
        documentId: string;
        content: string;
        folderId?: string;
        fileName: string;
        overwriteFileId: string;
      } = {
        documentId,
        content,
        fileName,
        overwriteFileId: collisionFile.id,
      };
      if (currentFolder !== undefined) {
        uploadInput.folderId = currentFolder;
      }
      const created = await gdriveApi.uploadFile(uploadInput);
      setCollisionFile(null);
      toast.success(`Saved to Drive as “${created.fileName}”`);
      onOpenChange(false);
      onSaved?.();
    } catch (error) {
      toast.error(
        error instanceof DriveError ? driveErrorMessage(error) : "Save to Drive didn't complete",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsCopy = async () => {
    if (!collisionFile) return;
    setSaving(true);
    try {
      const copyFileName = `copy of ${fileName}`;
      const uploadInput: {
        documentId: string;
        content: string;
        folderId?: string;
        fileName: string;
      } = {
        documentId,
        content,
        fileName: copyFileName,
      };
      if (currentFolder !== undefined) {
        uploadInput.folderId = currentFolder;
      }
      const created = await gdriveApi.uploadFile(uploadInput);
      setCollisionFile(null);
      setFileName(created.fileName);
      toast.success(`Saved to Drive as “${created.fileName}”`);
      onOpenChange(false);
      onSaved?.();
    } catch (error) {
      toast.error(
        error instanceof DriveError ? driveErrorMessage(error) : "Save to Drive didn't complete",
      );
    } finally {
      setSaving(false);
    }
  };

  // Truncate folder names to at most 10 characters.
  const truncateName = (name: string) => (name.length > 10 ? `${name.slice(0, 10)}…` : name);

  // Breadcrumbs: max 4 folder names shown. When more than 4 levels are
  // navigated, collapse the earlier ones into "…" near the back button and
  // keep only the last four folder names.
  const allBreadcrumbItems: Array<{ id: string; name: string }> = breadcrumbs;
  const visibleBreadcrumbs: Array<
    { index: number; item: { id: string; name: string } } | "ellipsis"
  > =
    breadcrumbs.length <= 4
      ? allBreadcrumbItems.map((item, index) => ({ index, item }))
      : [
          "ellipsis",
          ...allBreadcrumbItems.slice(-4).map((item, i) => ({
            index: allBreadcrumbItems.length - 4 + i,
            item,
          })),
        ];

  // Infinite scroll: load next page when the sentinel at the bottom becomes visible.
  // Only set up the observer after the initial listFolder has populated pageTokenRef.current,
  // otherwise the first intersection fires before pageTokenRef is set and never re-fires.
  useEffect(() => {
    if (!open || !initialLoadComplete) return;

    let observer: IntersectionObserver | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const setup = () => {
      const container = scrollContainerRef.current;
      const sentinel = sentinelRef.current;
      if (!container || !sentinel) {
        timer = setTimeout(setup, 50);
        return;
      }

      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (
              entry.isIntersecting &&
              pageTokenRef.current !== undefined &&
              !isFetchingRef.current
            ) {
              const token = pageTokenRef.current;
              void listFolder(activeFolderIdRef.current, token, true);
            }
          }
        },
        { root: container, threshold: 1.0 },
      );

      observer.observe(sentinel);
    };

    setup();

    return () => {
      if (timer) clearTimeout(timer);
      observer?.disconnect();
    };
  }, [open, listFolder, initialLoadComplete]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-160 sm:max-h-[70vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Save to Google Drive</DialogTitle>
            <DialogDescription>
              Choose a Drive folder and file name for this draft.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-4">
            <div className="mb-4">
              <Label>File name</Label>
              <Input
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                disabled={saving}
              />
            </div>

            {hasKnownDestination.current && !showFolderPicker ? (
              // Show the known import location instead of browsing folders.
              <div className="mb-4 p-3 rounded-lg bg-muted border border-border">
                <div className="flex items-center gap-2 mb-2">
                  <Folder className="size-4 text-muted-foreground" />
                  <span className="text-sm font-medium">{currentFolderName ?? "My Drive"}</span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={chooseDifferentLocation}
                  disabled={loading}
                >
                  Choose different location
                </Button>
              </div>
            ) : (
              // Folder picker UI.
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={selectRoot}
                    disabled={loading}
                    className={
                      currentFolder === undefined ? "bg-accent text-accent-foreground" : undefined
                    }
                  >
                    <Home className="size-4" /> My Drive
                  </Button>
                  {breadcrumbs.length > 0 && (
                    <Button
                      className="pl-0"
                      variant="link"
                      size="sm"
                      onClick={goBack}
                      disabled={loading}
                    >
                      <ChevronRight className="size-4 rotate-180" /> Back
                    </Button>
                  )}
                  <div className="flex items-center gap-1 max-w-full overflow-hidden">
                    {visibleBreadcrumbs.map((entry, i) => {
                      if (entry === "ellipsis") {
                        return (
                          <span key={i} className="text-xs text-muted-foreground shrink-0">
                            …
                          </span>
                        );
                      }

                      const { index, item } = entry;
                      const isLast = index === allBreadcrumbItems.length - 1;
                      const name = truncateName(item.name);

                      return (
                        <span key={i} className="text-xs text-muted-foreground flex items-center">
                          {i > 0 && <ChevronRight className="size-3.5 shrink-0" />}
                          {isLast ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-sm font-medium shrink-0 truncate">
                                  {name}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>{item.name}</TooltipContent>
                            </Tooltip>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  onClick={() => {
                                    setBreadcrumbs(breadcrumbs.slice(0, index + 1));
                                    pageTokenRef.current = undefined;
                                    void listFolder(breadcrumbs[index]!.id);
                                  }}
                                  className="text-sm underline underline-offset-4 hover:text-foreground shrink-0 truncate"
                                >
                                  {name}
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>{item.name}</TooltipContent>
                            </Tooltip>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div ref={scrollContainerRef} className="space-y-1 max-h-[40vh] overflow-y-auto">
                  {files.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer select-none hover:bg-accent"
                      onClick={() => void openFolder(f)}
                    >
                      <Folder className="size-4 text-muted-foreground" />
                      <span className="flex-1 min-w-0 truncate">{f.name}</span>
                    </div>
                  ))}
                  <div ref={sentinelRef} />
                  {files.length === 0 && !loading && !loadingMore && (
                    <div className="text-center py-8 text-sm text-muted-foreground">
                      No folders here.
                    </div>
                  )}
                  {loading && (
                    <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                      Loading…
                    </div>
                  )}
                  {loadingMore && (
                    <div className="flex items-center justify-center py-2 text-xs text-muted-foreground">
                      loading more files…
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" loading={saving} disabled={saving || !fileName.trim()} onClick={save}>
              <Save className="size-4 mr-2" /> Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {collisionFile && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setCollisionFile(null);
          }}
        >
          <DialogContent className="sm:max-w-90">
            <DialogHeader>
              <DialogTitle>File already exists</DialogTitle>
              <DialogDescription>
                “{collisionFile.name}” already exists in this Drive folder. What would you like to
                do?
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setCollisionFile(null)}>
                Cancel
              </Button>
              <Button variant="destructive" size="sm" loading={saving} onClick={handleOverwrite}>
                Overwrite
              </Button>
              <Button size="sm" loading={saving} onClick={handleSaveAsCopy}>
                Save as copy
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
