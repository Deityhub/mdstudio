// Client-side cache for Google Drive folder listings.
// Keyed by folder id (or "root" for My Drive root) so navigating back and
// forth between folders doesn't re-fetch the same listing from the Drive API.
import type { GDriveFile } from "./protocol";

interface CachedListing {
  files: GDriveFile[];
}

const cache = new Map<string, CachedListing>();

export const gdriveFileCache = {
  get: (folderId: string | undefined): CachedListing | undefined => cache.get(folderId ?? "root"),

  set: (folderId: string | undefined, files: GDriveFile[]) => {
    cache.set(folderId ?? "root", { files });
  },

  clear: () => {
    cache.clear();
  },
};
