// Import one or more Markdown files from Google Drive into local drafts.
import { ExternalLink as DriveIcon, Folder, FileText, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { documentStore, type MdDocument } from "@/lib/storage/documentStore";
import { gdriveApi, type ImportResult, type GDriveFile } from "@/lib/gdrive/api";
import { toast } from "sonner";

export function DriveImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [files, setFiles] = useState<GDriveFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!open) {
      setFiles([]);
      setSelected(new Set());
      setBreadcrumbs([]);
      return;
    }
    void listFolder(undefined);
  }, [open]);

  const listFolder = async (folderId: string | undefined) => {
    setLoading(true);
    try {
      const listInput: { folderId?: string; orderBy: string } = { orderBy: "folder,name" };
      if (folderId) listInput.folderId = folderId;
      const r = await gdriveApi.files(listInput);
      console.error(
        "[gdrive] import: listFolder result=",
        r.files.map((f) => ({ id: f.id, name: f.name, kind: f.kind })),
        "folderId=",
        folderId,
      );
      setFiles(
        r.files.filter((f) => f.kind === "folder" || /\.md|\.markdown|\.txt$/i.test(f.name)),
      );
    } catch {
      toast.error("Couldn't read Drive folder");
    } finally {
      setLoading(false);
    }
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

  const toggle = (id: string) =>
    setSelected((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const importSelected = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    setImporting(true);
    try {
      const results = await gdriveApi.importFiles(ids);
      const ok = results.filter((r): r is Extract<ImportResult, { ok: true }> => r.ok);
      const failed = results.filter((r) => !r.ok);
      if (failed.length)
        toast.error(
          `${failed.length} of ${ids.length} file(s) didn't import: ${failed
            .map((f) => f.error)
            .join(", ")}`,
        );
      if (ok.length) {
        // Download each file's text and create a local draft.
        let first: MdDocument | undefined;
        for (const result of ok) {
          const text = await gdriveApi.downloadFile(result.driveFileId);
          const d = await documentStore.create({
            id: result.id,
            content: text,
            title: result.title,
            name: result.title,
          });
          first ??= d;
        }
        toast.success(
          ok.length === 1 ? `Imported "${ok[0]!.title}"` : `Imported ${ok.length} drafts`,
        );
        onOpenChange(false);
        if (first) {
          // navigate is not available here; the parent handles opening. Reload list via callback.
          void window.dispatchEvent(
            new CustomEvent("mdstudio:drive-imported", { detail: { docId: first.id } }),
          );
        }
      }
    } catch {
      toast.error("Import didn't complete");
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-160 sm:max-h-[70vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Import from Google Drive</DialogTitle>
          <DialogDescription>Choose Markdown files to import as new drafts.</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-auto border-b border-border p-4">
          <div className="flex items-center gap-2 mb-4">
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
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-muted-foreground">
              {files.length} item(s)
            </span>
          </div>
          <div className="space-y-1">
            {files.map((f) => (
              <div
                key={f.id}
                className="flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer select-none hover:bg-accent"
                onClick={() => (f.kind === "folder" ? void openFolder(f) : toggle(f.id))}
              >
                {f.kind === "folder" ? (
                  <Folder className="size-4 text-muted-foreground" />
                ) : (
                  <FileText className="size-4 text-muted-foreground" />
                )}
                <span className="flex-1 min-w-0 truncate">{f.name}</span>
                {f.kind !== "folder" && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle(f.id);
                    }}
                    className="shrink-0 p-1 rounded hover:bg-accent"
                    aria-label={selected.has(f.id) ? "Deselect" : "Select"}
                  >
                    {selected.has(f.id) ? (
                      <DriveIcon className="size-4" />
                    ) : (
                      <CircleSelect className="size-4" />
                    )}
                  </button>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                Loading…
              </div>
            )}
            {files.length === 0 && !loading && (
              <div className="text-center py-8 text-sm text-muted-foreground">
                No importable Markdown files here.
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            loading={importing}
            disabled={selected.size === 0}
            onClick={importSelected}
          >
            {importing ? "Importing…" : `Import ${selected.size}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CircleSelect({ className }: { className: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" strokeWidth="1.5" />
    </svg>
  );
}
