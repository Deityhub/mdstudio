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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { gdriveApi, type GDriveFile } from "@/lib/gdrive/api";
import { toast } from "sonner";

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
  const [saving, setSaving] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const firstOpen = useRef(true);
  const hasKnownDestination = useRef(false);

  const listFolder = useCallback(async (folderId: string | undefined) => {
    setLoading(true);
    try {
      const listInput: { folderId?: string; orderBy: string } = { orderBy: "folder,name" };
      if (folderId) listInput.folderId = folderId;
      const r = await gdriveApi.files(listInput);
      setFiles(r.files.filter((f) => f.kind === "folder"));
      setCurrentFolder(folderId);
      setCurrentFolderName(folderId === undefined ? "My Drive" : undefined);
    } catch {
      toast.error("Couldn't read Drive folder");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      firstOpen.current = true;
      hasKnownDestination.current = false;
      setShowFolderPicker(false);
      setFiles([]);
      setBreadcrumbs([]);
      setCurrentFolder(undefined);
      setCurrentFolderName(undefined);
      setFileName(defaultFileName);
      return;
    }
    if (firstOpen.current) {
      firstOpen.current = false;
      setFileName(initialFileName ?? defaultFileName);
    }

    // If a folder is pre-filled (from import), use it directly without browsing.
    if (initialFolderId) {
      setCurrentFolder(initialFolderId);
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
          setCurrentFolderName(dest.folderName);
          setFileName(dest.fileName);
          setShowFolderPicker(false);
          hasKnownDestination.current = true;
        })
        .catch(() => {
          // No existing destination: show the folder picker.
          setShowFolderPicker(true);
          void listFolder(undefined);
        });
    } else {
      setShowFolderPicker(true);
      void listFolder(undefined);
    }
  }, [open, documentId, initialFolderId, initialFileName, defaultFileName, listFolder]);

  const chooseDifferentLocation = () => {
    setShowFolderPicker(true);
    setCurrentFolder(undefined);
    setCurrentFolderName(undefined);
    void listFolder(undefined);
  };

  const selectRoot = () => {
    setCurrentFolder(undefined);
    setCurrentFolderName("My Drive");
    setBreadcrumbs([]);
    void listFolder(undefined);
  };

  const openFolder = async (file: GDriveFile) => {
    setBreadcrumbs((bs) => [...bs, { id: file.id, name: file.name }]);
    await listFolder(file.id);
  };

  const goBack = async () => {
    const next = breadcrumbs.slice(0, -1);
    setBreadcrumbs(next);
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
    } catch {
      toast.error("Save to Drive didn't complete");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-140 sm:max-h-[70vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Save to Google Drive</DialogTitle>
          <DialogDescription>Choose a Drive folder and file name for this draft.</DialogDescription>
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
                  <Button variant="ghost" size="sm" onClick={goBack} disabled={loading}>
                    <ChevronRight className="size-4 rotate-180" /> Back
                  </Button>
                )}
                {breadcrumbs.map((b, i) => (
                  <span key={i} className="text-xs text-muted-foreground flex items-center gap-1">
                    {i > 0 && <ChevronRight className="size-3.5" />}
                    <button
                      onClick={() => {
                        setBreadcrumbs(breadcrumbs.slice(0, i + 1));
                        void listFolder(i === 0 ? undefined : breadcrumbs[i - 1]!.id);
                      }}
                      className="text-sm underline underline-offset-4 hover:text-foreground"
                    >
                      {b.name}
                    </button>
                  </span>
                ))}
              </div>
              <div className="space-y-1">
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
                {files.length === 0 && !loading && (
                  <div className="text-center py-8 text-sm text-muted-foreground">
                    No folders here.
                  </div>
                )}
                {loading && (
                  <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                    Loading…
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
  );
}
