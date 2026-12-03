// Import one or more Markdown files from Google Drive into local drafts.
import { ExternalLink as DriveIcon, Folder, FileText, ChevronRight } from "lucide-react";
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
import { documentStore, type MdDocument } from "@/lib/storage/documentStore";
import { gdriveApi, type ImportResult, type GDriveFile } from "@/lib/gdrive/api";
import { gdriveFileCache } from "@/lib/gdrive/fileCache";
import { toast } from "sonner";

const PAGE_SIZE = 50;

// Drive API query: folders + markdown/text files, not trashed.
const IMPORT_Q =
  "mimeType = 'application/vnd.google-apps.folder' or name contains '.md' or name contains '.markdown' or name contains '.txt'";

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
  const [loadingMore, setLoadingMore] = useState(false);
  const [importing, setImporting] = useState(false);
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // Refs to avoid stale closures in the IntersectionObserver callback.
  const pageTokenRef = useRef<string | undefined>(undefined);
  const isFetchingRef = useRef(false);
  // Folder whose listing pageTokenRef.current belongs to. Keep this in a ref so the
  // IntersectionObserver can read it without relying on a stale render closure.
  const activeFolderIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!open) {
      setFiles([]);
      setSelected(new Set());
      setBreadcrumbs([]);
      pageTokenRef.current = undefined;
      activeFolderIdRef.current = undefined;
      setInitialLoadComplete(false);
      return;
    }
    void listFolder(undefined);
  }, [open]);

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
        const baseFiles = append ? files : (cached?.files ?? []);

        const q = folderId
          ? `'${folderId}' in parents and trashed = false and (${IMPORT_Q})`
          : `'root' in parents and trashed = false and (${IMPORT_Q})`;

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
    [files],
  );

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

  // Truncate folder names to at most 10 characters.
  const truncateName = (name: string) => (name.length > 10 ? `${name.slice(0, 10)}…` : name);

  // Breadcrumbs: max 4 folder names shown. When more than 4 levels are
  // navigated, collapse the earlier ones into "…" near the back button and
  // keep only the last four folder names.
  const allBreadcrumbItems: Array<{ id: string | undefined; name: string }> = [
    { id: undefined, name: "My Drive" },
    ...breadcrumbs,
  ];
  const visibleBreadcrumbs: Array<
    { index: number; item: { id: string | undefined; name: string } } | "ellipsis"
  > =
    breadcrumbs.length <= 4
      ? allBreadcrumbItems.map((item, index) => ({ index, item }))
      : [
          { index: 0, item: allBreadcrumbItems[0]! },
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-160 sm:max-h-[70vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Import from Google Drive</DialogTitle>
          <DialogDescription>Choose Markdown files to import as new drafts.</DialogDescription>
        </DialogHeader>
        <div ref={scrollContainerRef} className="flex-1 overflow-auto border-b border-border p-4">
          <div className="flex items-center gap-2 mb-4">
            {breadcrumbs.length > 0 && (
              <Button className="pl-0" variant="link" size="sm" onClick={goBack} disabled={loading}>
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
                const isMyDrive = index === 0;
                const isLast = index === allBreadcrumbItems.length - 1;
                const name = truncateName(item.name);

                return (
                  <span key={i} className="text-xs text-muted-foreground flex items-center">
                    {i > 0 && <ChevronRight className="size-3.5 shrink-0" />}
                    {isMyDrive ? (
                      <button
                        onClick={() => {
                          setBreadcrumbs([]);
                          pageTokenRef.current = undefined;
                          void listFolder(undefined);
                        }}
                        className="text-sm underline underline-offset-4 hover:text-foreground shrink-0 truncate"
                      >
                        {name}
                      </button>
                    ) : isLast ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="text-sm font-medium shrink-0 truncate">{name}</span>
                        </TooltipTrigger>
                        <TooltipContent>{item.name}</TooltipContent>
                      </Tooltip>
                    ) : (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            onClick={() => {
                              setBreadcrumbs(breadcrumbs.slice(0, index));
                              pageTokenRef.current = undefined;
                              void listFolder(breadcrumbs[index - 1]?.id);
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
          <div className="space-y-1">
            {files.map((f) => {
              const isSelected = selected.has(f.id);
              return (
                <div
                  key={f.id}
                  className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer select-none hover:bg-accent transition-colors ${
                    isSelected ? "bg-accent text-accent-foreground" : ""
                  }`}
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
                      aria-label={isSelected ? "Deselect" : "Select"}
                    >
                      {isSelected ? (
                        <DriveIcon className="size-4" />
                      ) : (
                        <CircleSelect className="size-4" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
            <div ref={sentinelRef} />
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
            {files.length === 0 && !loading && !loadingMore && (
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
      <circle cx={12} cy={12} r={3} strokeWidth={1.5} />
    </svg>
  );
}
