import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { VersionTag } from "@/components/VersionTag";
import { AccountMenu } from "@/components/studio/AccountMenu";
import type { SearchEntry } from "@/lib/search/rank";
import { onJump, registerSearchSource, takeJump } from "@/lib/search/registry";
import { SearchButton } from "@/components/search/SearchButton";
import { cloudReady, useAccount } from "@/lib/account/store";
import { askToConfirmEmail } from "@/lib/account/verify-prompt";
import { ReviewComments } from "@/components/studio/ReviewComments";
import { PUBLISH_AFTER_CONNECT, PublishDialog } from "@/components/studio/PublishDialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CollabDialog } from "@/components/studio/CollabDialog";
import { LiveComments } from "@/components/studio/LiveComments";
import { LocalImagesDialog } from "@/components/studio/LocalImagesDialog";
import { DriveImportConfirmDialog } from "@/components/studio/DriveImportConfirmDialog";
import { type Composing, ThreadDialog } from "@/components/studio/ThreadDialog";
import { CollabStatus } from "@/components/studio/CollabStatus";
import type { SharedRow } from "@/components/studio/Library";
import { CollabError, collabApi } from "@/lib/collab/api";
import { useCollabSession, useSessionState, useThreads } from "@/lib/collab/hooks";
import { sortLocalImages, warnLocalImages as noteLocalImages } from "@/lib/collab/images";
import { detachShared, openShared, removeShared } from "@/lib/collab/shared";
import { useSharedWithMe } from "@/lib/collab/sharedHooks";
import { ShareDialog } from "@/components/studio/ShareDialog";
import { ShareChooser } from "@/components/studio/ShareChooser";
import { clearShares, useShares } from "@/lib/share/hooks";
import {
  addToCloud,
  removeFromCloud,
  requestPull,
  syncLabel,
  syncNow,
  useCloud,
  useSync,
} from "@/lib/sync/hooks";
import { useGDrive } from "@/lib/gdrive/hooks";
import { gdriveApi } from "@/lib/gdrive/api";
import { downloadFile } from "@/lib/gdrive/driveBrowser";
import { DriveError } from "@/lib/gdrive/protocol";
import { githubApi } from "@/lib/github/api";
import { type CloudRevision, fetchCloudRevision, listCloudRevisions } from "@/lib/sync/revisions";
import { cloudOwners, isVisibleDoc } from "@/lib/sync/meta";
import { ClientOnly, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  Image as ImageIcon,
  Upload,
  Archive,
  SlidersHorizontal,
  FolderUp,
  Share2,
  Send,
  Github,
  FileUp,
  ExternalLink as Drive,
  MonitorDown,
  Download,
  Copy,
  Columns2,
  PanelLeft,
  Files,
  Settings,
  FileText,
  Eye,
  AlertTriangle,
  Info,
  CircleAlert,
  CheckCircle2,
  ListTree,
  Tags,
  History,
  MessageSquare,
  MessageSquarePlus,
  PencilLine,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SiteNotice } from "@/components/SiteNotice";
import { cn } from "@/lib/utils";
import { clampLibraryWidth, LIBRARY_WIDTH } from "@/lib/ui/layout";
import { HistoryPanel } from "@/components/studio/HistoryPanel";
import { Library } from "@/components/studio/Library";
import { historyStore, type Revision } from "@/lib/storage/history";
import { normalizeFolder, resolveFolder } from "@/lib/storage/library";
import { runChecks } from "@/lib/checker/run";
import { loadConfig, saveConfig } from "@/lib/checker/storage";
import { DEFAULT_CONFIG, type CheckConfig } from "@/lib/checker/config";
import { RulesDialog } from "@/components/studio/RulesDialog";
import { buildArchive, parseArchive, type ImportedDoc } from "@/lib/storage/archive";
import { useInstallPrompt, useOnline } from "@/lib/pwa/hooks";
import { createZip, readZip, ZIP_LIMITS, type ZipEntry } from "@/lib/storage/zip";
import {
  documentStore,
  docTitle,
  indexedDbStore,
  emptyDocument,
  NEW_DOC_ID,
  sampleDocument,
  type MdDocument,
} from "@/lib/storage/documentStore";
import { compressImage, kb, safeImageName } from "@/lib/editor/images";
import { rewriteImageRefs, shrinkImage } from "@/lib/editor/shrink";
import { imageMessage, uploadImage } from "@/lib/account/assets";
import { dataUriToBytes } from "@/lib/storage/archive";
import {
  PROFILES,
  type Profile,
  renderMarkdown,
  type Issue,
  getOutline,
  getStats,
  deriveTitle,
  isHttpUrl,
  slugify,
  finalizeText,
  normalizeMarkdown,
  embedImages,
  htmlToMarkdown,
  supports,
  splitFrontMatter,
  joinFrontMatter,
} from "@/lib/markdown/markdown";
import { parseProfile } from "@/lib/markdown/profiles";
import type { Change, Context, Edit, Snapshot } from "@/lib/editor/editing";
import { findLinkAt, insertImage, insertLink, type FoundLink } from "@/lib/editor/editing-insert";
import { hydrateDiagrams, renderDiagramFor, withCachedDiagrams } from "@/lib/markdown/diagrams";
import { useEasedValue } from "@/lib/ui/useEasedValue";
import { useResolvedTheme } from "@/lib/ui/useResolvedTheme";
import { renderExportBody, standaloneDocument } from "@/lib/markdown/export";
import { ensureMath, hasMathSyntax, isMathLoaded } from "@/lib/markdown/math";
import { patchHtml } from "@/lib/markdown/preview-dom";
import { blockAtLine, lineOfTarget, previewBlocks } from "@/lib/markdown/source-lines";
import { buildAnchors, lineToY, yToLine, type Anchors } from "@/lib/markdown/scroll-map";
import { insertTable } from "@/lib/editor/tables";
import { EditorToolbar, type ToolbarHandle } from "./EditorToolbar";
import { ShortcutsDialog } from "./ShortcutsDialog";
import {
  ImageDialog,
  LinkDialog,
  TableDialog,
  type ImageSubmit,
  type LinkDialogState,
} from "./InsertDialogs";
import type { EditorHandle } from "./MarkdownEditor";
import { AiWriter } from "./AiWriter";
import { AiEditDialog, type AiEdit } from "./AiEditDialog";
import { AiBulkFixDialog, type BulkFix } from "./AiBulkFixDialog";
import { canFix, fixInstruction, fixTarget, groupFixes } from "@/lib/ai/fix";
import { AiMenuItems } from "./AiMenuItems";
import { AiIntegrationsDialog } from "./AiIntegrationsDialog";
import type { AiActionId } from "@/lib/ai/actions";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TOnPicked } from "@/lib/gdrive/picker";

const NO_IMAGES: Record<string, string> = {};
const noop = () => undefined;
const NO_CONTEXT: Context = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  highlight: false,
  heading: 0,
  quote: false,
  list: null,
  codeLang: null,
  table: false,
  alert: null,
};
type SaveState = "saved" | "saving" | "error";

const MarkdownEditor = lazy(() => import("./MarkdownEditor"));

type View = "split" | "editor" | "preview";
type Panel = "checks" | "outline" | "meta" | "history" | "comments" | null;

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readFile(file: File) {
  return file.text();
}

export function Studio({ docId }: { docId: string }) {
  const navigate = useNavigate();
  // effects use it without depending on it: its identity changes with every route change
  const go = useRef(navigate);
  go.current = navigate;
  // The studio is a fixed app shell: only the panes inside it scroll, never the page.
  useEffect(() => {
    document.documentElement.classList.add("studio-open");
    return () => document.documentElement.classList.remove("studio-open");
  }, []);
  const [doc, setDoc] = useState<MdDocument | null>(null);
  const [docs, setDocs] = useState<MdDocument[]>([]);
  const [missing, setMissing] = useState(false);
  const [profile, setProfile] = useState<Profile>("gfm-extended");
  const [view, setView] = useState<View>("split");
  const [panel, setPanel] = useState<Panel>(null);
  const [library, setLibrary] = useState(true);
  const [libraryWidth, setLibraryWidth] = useState<number>(LIBRARY_WIDTH.default);
  const [focus, setFocus] = useState(false);
  const [ctx, setCtx] = useState<Context>(NO_CONTEXT);
  const [linkDialog, setLinkDialog] = useState<{
    open: boolean;
    initial: LinkDialogState;
    found: FoundLink | null;
  }>({ open: false, initial: { text: "", url: "", title: "", editing: false }, found: null });
  const [imageDialog, setImageDialog] = useState({ open: false, initialAlt: "" });
  const [tableDialog, setTableDialog] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [aiEdit, setAiEdit] = useState<(AiEdit & { from: number; to: number }) | null>(null);
  const [bulkFix, setBulkFix] = useState<BulkFix | null>(null);
  const [aiIntegrations, setAiIntegrations] = useState(false);
  const [selRect, setSelRect] = useState<{ x: number; top: number; bottom: number } | null>(null);
  const toolbar = useRef<ToolbarHandle>(null);
  const [compact, setCompact] = useState(false);
  const [phone, setPhone] = useState(false);
  const [mobileLibrary, setMobileLibrary] = useState(false);
  // the panel only exists on phones and in focus mode; leaving both closes it for good
  useEffect(() => {
    if (!compact && !focus) setMobileLibrary(false);
  }, [compact, focus]);
  // Panels open beside the editor, except on phones and in focus mode, where they open as a panel
  // from the right so the writing area never shrinks. Leaving both closes the panel for good.
  const overlay = compact || focus;
  useEffect(() => {
    if (!overlay) setMobilePanel(null);
  }, [overlay]);
  const [mobilePanel, setMobilePanel] = useState<Panel>(null);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1280px)");
    const small = window.matchMedia("(max-width: 767px)");
    const sync = () => {
      setCompact(!desktop.matches);
      setPhone(small.matches);
    };
    sync();
    desktop.addEventListener("change", sync);
    small.addEventListener("change", sync);
    return () => {
      desktop.removeEventListener("change", sync);
      small.removeEventListener("change", sync);
    };
  }, []);
  const [normalize, setNormalize] = useState(false);
  const [checkConfig, setCheckConfig] = useState<CheckConfig>(DEFAULT_CONFIG);
  const [rulesOpen, setRulesOpen] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const startAi = (action: AiActionId) => {
    const snap = editor.current?.getSnapshot();
    if (!snap || snap.from === snap.to) {
      toast.info("Select some text first");
      return;
    }
    setSelRect(null);
    setAiEdit({ action, text: snap.text.slice(snap.from, snap.to), from: snap.from, to: snap.to });
  };
  /** Asks the AI to fix one flagged problem, in the paragraph, code block or front matter it is in. */
  const fixIssue = (issue: Issue) => {
    const target = fixTarget(content, issue);
    if (!target) {
      toast.info("Couldn't find the text for this check");
      return;
    }
    setAiEdit({
      ...target,
      label: issue.rule === "missing-alt" ? "Suggest alt text" : "Fix with AI",
      instruction: fixInstruction(issue, profile),
    });
  };
  /** Puts the suggestion where the selection was, in one step, unless that text has changed meanwhile. */
  const acceptAi = (insert: string) => {
    const e = editor.current;
    if (!e || !aiEdit) return;
    const { text, from, to } = aiEdit;
    if (e.getSnapshot().text.slice(from, to) !== text) {
      toast.error("The selected text changed, so nothing was replaced");
      return;
    }
    e.apply({ changes: [{ from, to, insert }], from, to: from + insert.length });
    setAiEdit(null);
    toast.success("AI suggestion applied", { description: "Undo puts the old text back." });
  };
  /** Groups the checks the AI can fix by their block, for one pass over the whole draft. */
  const fixAllIssues = () => {
    const groups = groupFixes(content, issues);
    if (!groups.length) {
      toast.info("Nothing here the AI can fix");
      return;
    }
    setBulkFix({ groups, text: content });
  };
  /**
   * Puts every accepted block back in one step, unless a block's text changed while the AI was
   * working; a block that moved is skipped and counted, the others still go in.
   */
  const acceptBulkFix = (changes: Change[]) => {
    const e = editor.current;
    if (!e || !bulkFix) return;
    const now = e.getSnapshot().text;
    const ok = [...changes]
      .sort((a, b) => a.from - b.from)
      .filter((c) => now.slice(c.from, c.to) === bulkFix.text.slice(c.from, c.to));
    if (!ok.length) {
      toast.error("The draft changed, so nothing was replaced");
      return;
    }
    const first = ok[0]!;
    e.apply({ changes: ok, from: first.from, to: first.from + first.insert.length });
    setBulkFix(null);
    const skipped = changes.length - ok.length;
    toast.success(`AI fixed ${ok.length} block${ok.length === 1 ? "" : "s"}`, {
      description: skipped
        ? `${skipped} block${skipped === 1 ? "" : "s"} changed while the AI worked, so ${
            skipped === 1 ? "it was" : "they were"
          } left out. Undo brings the old text back.`
        : "Undo puts the old text back.",
    });
  };
  const preview = useRef<HTMLDivElement>(null);
  const install = useInstallPrompt();
  const online = useOnline();
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  // When one pane scrolls the other, the other's scroll event is an echo of that and must not scroll
  // the first one back. Only that echo is ignored (matched by position), so the user's own scrolling
  // is never dropped.
  const driven = useRef<{ pane: "editor" | "preview"; top: number; at: number } | null>(null);
  const drive = (pane: "editor" | "preview", top: number) => {
    driven.current = { pane, top, at: Date.now() };
  };
  const isEcho = (pane: "editor" | "preview", top: number) => {
    const d = driven.current;
    if (!d || d.pane !== pane) return false;
    if (Date.now() - d.at > 300 || Math.abs(top - d.top) > 2) {
      driven.current = null;
      return false;
    }
    driven.current = null;
    return true;
  };

  // load prefs + docs
  useEffect(() => {
    const p = parseProfile(localStorage.getItem("md:profile"));
    if (p) setProfile(p);
    setNormalize(localStorage.getItem("md:normalize") === "1");
    setCheckConfig(loadConfig());
    const w = localStorage.getItem("md:library-width");
    if (w) setLibraryWidth(clampLibraryWidth(w));
  }, []);
  // Saved where the choice is made, not in an effect: an effect on mount would overwrite the
  // stored value with the default before (or while) it is loaded.
  const chooseProfile = (p: Profile) => {
    setProfile(p);
    localStorage.setItem("md:profile", p);
  };
  const resizeLibrary = (width: number, save = true) => {
    const w = clampLibraryWidth(width);
    setLibraryWidth(w);
    if (save) localStorage.setItem("md:library-width", String(w));
    return w;
  };
  const chooseCheckConfig = (config: CheckConfig) => {
    setCheckConfig(config);
    saveConfig(config);
  };
  const chooseNormalize = (on: boolean) => {
    setNormalize(on);
    localStorage.setItem("md:normalize", on ? "1" : "0");
  };

  const [folderNames, setFolderNames] = useState<string[]>([]);
  // A draft kept in the cloud belongs to its account: it is hidden while anyone else, or nobody,
  // is signed in. Until the server has answered, nothing that belongs to an account is shown.
  const accountState = useAccount();
  const {
    user: account,
    loaded: accountLoaded,
    images: hostingOn,
    githubPublish,
    googleDrive,
  } = accountState;
  const gdrive = useGDrive();
  // The cloud is open to accounts whose email is confirmed (or when this server sends no mail).
  const cloudOn = cloudReady(accountState);
  const visibleTo = useRef<string | undefined>(undefined);
  visibleTo.current = account?.id;
  const docIdRef = useRef(docId);
  docIdRef.current = docId;
  const refreshList = useCallback(
    () =>
      Promise.all([
        documentStore.list(),
        documentStore.folders.list(),
        cloudOwners(indexedDbStore),
      ]).then(([d, f, owners]) => {
        setDocs(d.filter((x) => isVisibleDoc(owners, x, visibleTo.current)));
        setFolderNames(f);
      }),
    [],
  );
  // The example (first visit) or a blank draft shown when nothing is stored (docId "new"). It lives
  // in memory only: it is saved when the writer first changes it, and dropped if drafts of their own turn up (signing in).
  const example = useRef<{ doc: MdDocument } | null>(null);
  // the id of a draft this studio just saved as its own and navigated to, so it is not reloaded
  const adopted = useRef<string | null>(null);
  useEffect(() => {
    if (!accountLoaded) return;
    setMissing(false);
    if (adopted.current === docId) {
      adopted.current = null;
      refreshList();
      return;
    }
    if (docId === NEW_DOC_ID) {
      // drop the draft that was open (a deleted one, say) so the editor never mounts with its text
      // and then reports the swap to the blank one as an edit
      setDoc(null);
      Promise.all([
        documentStore.list(),
        cloudOwners(indexedDbStore),
        documentStore.hadDraft(),
      ]).then(([all, owners, had]) => {
        const own = all.find((x) => isVisibleDoc(owners, x, account?.id));
        if (own) {
          example.current = null;
          go.current({ to: "/editor/$docId", params: { docId: own.id }, replace: true });
          return;
        }
        // the example is for a first visit; after that, nothing is shown that they did not write
        const sample = had ? emptyDocument() : sampleDocument();
        example.current = { doc: sample };
        setDoc(sample);
      });
      refreshList();
      return;
    }
    example.current = null;
    Promise.all([documentStore.get(docId), cloudOwners(indexedDbStore)]).then(([d, owners]) => {
      if (d && isVisibleDoc(owners, d, account?.id)) setDoc(d);
      else {
        setDoc(null);
        setMissing(true);
      }
    });
    refreshList();
  }, [docId, refreshList, accountLoaded, account?.id]);
  // Drafts arriving while the example is open (a sign-in pulling the cloud) replace it. The list in
  // memory only says "look": the store decides, because a stale list can still name a draft that
  // was just deleted.
  useEffect(() => {
    if (docId !== NEW_DOC_ID || !docs[0] || !doc || example.current?.doc !== doc) return;
    let live = true;
    Promise.all([documentStore.list(), cloudOwners(indexedDbStore)]).then(([all, owners]) => {
      const own = all.find((x) => isVisibleDoc(owners, x, visibleTo.current));
      if (!live || !own || example.current?.doc !== doc) return;
      example.current = null;
      go.current({ to: "/editor/$docId", params: { docId: own.id }, replace: true });
    });
    return () => {
      live = false;
    };
  }, [docs, docId, doc]);

  // autosave: debounced, but any unsaved draft is flushed before it can be lost
  const [historyVersion, setHistoryVersion] = useState(0);
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const saveSeq = useRef(0);
  const pending = useRef<MdDocument | null>(null);
  const flush = useCallback(() => {
    const d = pending.current;
    if (!d) return;
    pending.current = null;
    const seq = ++saveSeq.current;
    return documentStore
      .save(d)
      .then(() => {
        // the example just became a draft: carry on in it, under its own address
        if (example.current?.doc.id !== d.id) return;
        example.current = null;
        adopted.current = d.id;
        go.current({ to: "/editor/$docId", params: { docId: d.id }, replace: true });
      })
      .then(() =>
        historyStore
          .maybeSnapshot(d, Date.now())
          .then((r) => r && setHistoryVersion((v) => v + 1))
          .catch((error) => console.error("Couldn't keep a version of this draft", error)),
      )
      .then(refreshList)
      .then(() => {
        if (seq === saveSeq.current) setSaveState("saved");
      })
      .catch((error) => {
        console.error(error);
        if (seq !== saveSeq.current) return;
        setSaveState("error");
        // fixed id: repeated failures update one toast instead of stacking
        toast.error("Couldn't save this draft in the browser.", {
          id: "autosave-error",
          description:
            "Your text is still on screen. Export it or free up storage, then keep typing to retry.",
        });
      });
  }, [refreshList]);
  useEffect(() => {
    if (!doc) return;
    // the example is not saved until it has been changed
    if (example.current?.doc === doc) return;
    pending.current = doc;
    setSaveState("saving");
    const t = setTimeout(flush, 400);
    return () => clearTimeout(t);
  }, [doc, flush]);
  // Flush on draft switch, leaving the studio, hiding the tab (mobile) and closing it.
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [docId, flush]);

  // Optional account sync of the drafts chosen for the cloud: a no-op while signed out. Cloud
  // changes to the open draft wait while it has unsaved edits, then load into the editor.
  const sharedRefresh = useRef<() => Promise<unknown> | void>(() => undefined);
  const syncStatus = useSync(cloudOn ? account?.id : undefined, {
    isBusy: (id) => pending.current?.id === id,
    // invited, removed or stopped: the list of drafts shared with this account is read at once
    onCollab: () => sharedRefresh.current(),
    onReport: (report) => {
      if (report.applied.length || report.removed.length || report.detached.length)
        void refreshList();
      if (report.applied.includes(docId)) void documentStore.get(docId).then((d) => d && setDoc(d));
      if (report.removed.includes(docId)) setMissing(true);
      if (report.replaced.length)
        toast.info(
          `A newer edit from another device replaced ${report.replaced.length === 1 ? "a draft" : `${report.replaced.length} drafts`}`,
          {
            id: "sync-replaced",
            description: "The text it replaced is in the draft's History.",
          },
        );
      if (report.detached.length)
        toast.info("A draft is no longer in your cloud", {
          id: "sync-detached",
          description:
            "It was deleted on another device after you edited it here, so it stays on this device only.",
        });
      if (report.overLimit.length)
        toast.error("Your cloud is full", {
          id: "sync-full",
          description: `${report.overLimit.length === 1 ? "A draft" : `${report.overLimit.length} drafts`} stayed on this device only. Remove a draft from the cloud to make room.`,
        });
      if (report.tooLarge.length)
        toast.error("A draft is too large for the cloud", {
          id: "sync-large",
          description: "Drafts over 1 MB of text stay on this device.",
        });
    },
  });
  const cloudDrafts = useCloud();
  // A draft shared for editing is live: its text is a shared document the room holds, and this
  // browser edits it through a session. Until the text has arrived the draft is shown, not editable.
  // (a draft someone else owns is live as long as this account is invited to it)
  const liveTarget =
    cloudOn && account && doc
      ? doc.shared
        ? doc.shared.userId === account.id
          ? { ownerId: doc.shared.ownerId, draftId: doc.shared.id }
          : null
        : cloudDrafts.live.has(doc.id)
          ? { ownerId: account.id, draftId: doc.id }
          : null
      : null;
  const openSession = useCollabSession(
    liveTarget,
    {
      // this browser kept state of an earlier room: its text is not lost, it is in History
      onStale: (text) => {
        if (doc) void historyStore.save({ ...doc, content: text }, Date.now(), "replaced");
      },
      // the room keeps turning this browser away (removed, stopped or deleted while it was offline):
      // find out now what became of the draft, instead of trying for a long time
      onRefused: () => {
        if (doc?.shared) return sharedRefresh.current();
        requestPull();
        return new Promise((r) => setTimeout(r, 3000)); // the round runs in the background
      },
    },
    {
      id: account?.id ?? "",
      name: account?.displayName?.trim() || account?.email.split("@")[0] || "Someone",
    },
  );
  // the session of the draft on screen, not of the one just left (it closes a moment later)
  const collab =
    openSession &&
    openSession.draftId === liveTarget?.draftId &&
    openSession.ownerId === liveTarget.ownerId
      ? openSession
      : null;
  const collabState = useSessionState(collab);
  const collabReady = !!collab && collabState.ready;
  // Comments and suggestions on the words of a draft edited together
  const liveThreads = useThreads(collab && collabReady ? collab : null);
  const [composing, setComposing] = useState<Composing | null>(null);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [imagesDialog, setImagesDialog] = useState<"mine" | "missing" | null>(null);
  useEffect(() => {
    // a click on marked words opens the thread they belong to
    collab?.onPickThread((id) => {
      setActiveThread(id);
      if (overlay) setMobilePanel("comments");
      else setPanel("comments");
    });
  }, [collab, overlay]);
  // The live editor opens once the draft's saved copy shows the room's text (see below).
  const [mirrored, setMirrored] = useState(false);
  const waiting = !!liveTarget && !(collabReady && mirrored);
  const mirrorId = doc?.id;
  useEffect(() => {
    if (!collab || !collabReady || !mirrorId) return;
    const id = mirrorId;
    const mirror = (text: string) =>
      setDoc((d) => {
        if (!d || d.id !== id || d.content === text) return d;
        const next = { ...d, content: text, updatedAt: Date.now() };
        next.title = docTitle(next);
        return next;
      });
    mirror(collab.text());
    setMirrored(true);
    // the saved copy follows everyone's edits, so the library, the preview and export keep working offline
    const stop = collab.observe(mirror);
    return () => {
      stop();
      setMirrored(false);
    };
  }, [collab, collabReady, mirrorId]);

  // Drafts others invited this account to edit. One no longer on the list (removed, stopped,
  // deleted) stays on this device as an ordinary draft, and the person is told.
  const tellDetached = useCallback(
    (gone: MdDocument[]) => {
      void refreshList();
      for (const d of gone) {
        // the open draft is shown as it is on screen (what is saved may be a moment behind)
        if (d.id === docIdRef.current)
          setDoc((prev) => {
            if (!prev || prev.id !== d.id) return d;
            const { shared: _ended, ...plain } = prev;
            return plain;
          });
        toast.info(`You can no longer edit “${d.title}”`, {
          id: `shared-ended-${d.id}`,
          description:
            "A copy of its latest text stays on this device, as a draft of your own. Changes you made while offline stay on this device only.",
        });
      }
    },
    [refreshList],
  );
  const { items: sharedItems, refresh: refreshShared } = useSharedWithMe(
    cloudOn ? account?.id : undefined,
    tellDetached,
  );
  sharedRefresh.current = () => refreshShared();
  // the room says it is over (removed while editing, or it was stopped): settle it now
  useEffect(() => {
    if (collabState.status !== "ended" || !doc) return;
    if (doc.shared) {
      void detachShared(documentStore, indexedDbStore, doc.id).then((plain) => {
        if (plain) tellDetached([plain]);
        void refreshShared();
      });
      return;
    }
    // the owner's own draft: the cloud is asked what became of it, and again a moment later, because
    // a round leaves a draft alone while its latest edits are still waiting to be saved
    requestPull();
    const again = setTimeout(() => requestPull(), 1500);
    return () => clearTimeout(again);
    // only when the connection ends, not on every keystroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collabState.status]);
  const sharedRows = useMemo<SharedRow[]>(() => {
    const local = new Map(
      docs.flatMap((d) => (d.shared ? [[`${d.shared.ownerId}:${d.shared.id}`, d] as const] : [])),
    );
    const rows: SharedRow[] = sharedItems.map((i) => {
      const d = local.get(`${i.ownerId}:${i.id}`);
      local.delete(`${i.ownerId}:${i.id}`);
      return { ...i, title: d?.title ?? i.title, ...(d && { localId: d.id }) };
    });
    // opened before and not on the list that was read (offline): shown from what this device has
    for (const d of local.values())
      rows.push({
        ownerId: d.shared!.ownerId,
        id: d.shared!.id,
        title: d.title,
        ownerName: d.shared!.ownerName,
        localId: d.id,
      });
    return rows.sort((a, b) => a.title.localeCompare(b.title));
  }, [docs, sharedItems]);
  const openSharedRow = async (row: SharedRow) => {
    if (!account) return;
    const id = await openShared(documentStore, account.id, row);
    await refreshList();
    go.current({ to: "/editor/$docId", params: { docId: id } });
  };
  const leaveSharedRow = async (row: SharedRow) => {
    try {
      await collabApi.leave(row.ownerId, row.id);
    } catch (error) {
      // already gone is the same as left; anything else leaves things as they are
      if (!(error instanceof CollabError && error.code === "not_found")) {
        toast.error("Couldn't leave the draft", {
          description: "Check your connection and try again.",
        });
        return;
      }
    }
    if (row.localId) {
      if (row.localId === docId) pending.current = null;
      await removeShared(documentStore, indexedDbStore, row.localId, (id) =>
        historyStore.clear(id),
      );
      if (row.localId === docId)
        go.current({ to: "/editor/$docId", params: { docId: NEW_DOC_ID } });
    }
    await refreshList();
    await refreshShared();
    toast.success(`You left “${row.title}”`);
  };
  // The account's share links are read when something asks for them (the Share dialog, the
  // Comments panel), never in the background, so they cost nothing until used.
  useEffect(() => {
    if (!cloudOn || !account?.id) clearShares();
  }, [cloudOn, account?.id]);

  const historyOpen = (overlay ? mobilePanel : panel) === "history";
  // The versions the cloud keeps for this draft: read while History is open, and again after each
  // sync, since that is when the server may have kept another one.
  const [cloudRevs, setCloudRevs] = useState<{ items: CloudRevision[]; max: number } | null>(null);
  const inCloud = !!doc && cloudOn && cloudDrafts.linked.has(doc.id);
  useEffect(() => {
    if (!historyOpen || !inCloud || !doc || !account) return setCloudRevs(null);
    let live = true;
    void listCloudRevisions(account.id, doc.id).then(
      (r) => live && setCloudRevs(r ? { items: r.revisions, max: r.max } : null),
    );
    return () => {
      live = false;
    };
    // keyed on the draft's id and the sync time, not on the objects that change on every keystroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyOpen, inCloud, doc?.id, account?.id, syncStatus.at]);
  useEffect(() => {
    if (!historyOpen || !doc?.id) return;
    let live = true;
    historyStore.list(doc.id).then((r) => live && setRevisions(r));
    return () => {
      live = false;
    };
  }, [historyOpen, doc?.id, historyVersion]);

  const update = useCallback((patch: Partial<MdDocument>) => {
    setDoc((d) => {
      if (!d) return d;
      const next = { ...d, ...patch, updatedAt: Date.now() };
      next.title = docTitle(next);
      return next;
    });
  }, []);
  // In a live draft a new text (a restored version, the front matter form, an AI edit) is a small
  // edit of the shared one, so what others typed meanwhile is kept.
  const setContent = useCallback(
    (content: string) =>
      collabReady && collab ? collab.replaceText(content) : update({ content }),
    [update, collab, collabReady],
  );

  const content = doc?.content ?? "";
  // The preview and checks are rebuilt from the whole text, which takes longer the longer the draft
  // is. Other people's edits can arrive many times a second, so they follow no faster than that
  // work allows (see useEasedValue); the input itself is never held back.
  // (Not useDeferredValue: React abandons and restarts a deferred render whenever a key is pressed
  // meanwhile, so under continuous typing the same work is started again and again and never ends.)
  const [deferred, easedDone] = useEasedValue(content, doc?.id ?? null);
  const images = doc?.images ?? NO_IMAGES;
  // Images stored in only one browser are not shared with the others in a draft edited together
  const localImages = useMemo(
    () => (collabReady ? sortLocalImages(deferred, images) : { mine: [], missing: [] }),
    [collabReady, deferred, images],
  );
  const imageNotes = noteLocalImages(localImages, hostingOn && cloudOn);
  // KaTeX loads only when a document has math; bumping this re-renders once it is ready.
  const [mathVersion, setMathVersion] = useState(0);
  useEffect(() => {
    if (!supports("math", profile) || !hasMathSyntax(deferred) || isMathLoaded()) return;
    ensureMath()
      .then(() => setMathVersion((v) => v + 1))
      .catch((error) => {
        console.error(error);
        toast.error("Couldn't load math rendering. Check your connection and try again.", {
          id: "math-load",
        });
      });
  }, [deferred, profile]);
  // Diagram colors are baked into their SVG, so a theme change re-renders them.
  const theme = useResolvedTheme();
  const html = useMemo(() => {
    const rendered = renderMarkdown(deferred, profile, images, { sourceLines: true });
    // known diagrams go straight into the HTML so they never show up as code while typing
    const out = supports("mermaid", profile) ? withCachedDiagrams(rendered, theme) : rendered;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferred, profile, images, mathVersion, theme]);
  // Only the blocks that changed are replaced (see patchHtml), then pending diagrams render.
  // This runs before paint, so the preview never shows an intermediate state.
  const previewBody = useRef<HTMLElement | null>(null);
  const htmlRef = useRef(html);
  htmlRef.current = html;
  // Click-through sync: the editor cursor's block is marked in the preview, and a click on a block
  // in the preview puts the cursor on that block's first line.
  const effectiveView = phone && view === "split" ? "editor" : view;
  const [cursorLine, setCursorLine] = useState(1);
  // Images loading, fonts and a resized window change block heights without any re-render.
  useEffect(() => {
    const root = previewBody.current;
    if (!root) return;
    const watch = new ResizeObserver(() => {
      anchors.current = undefined;
    });
    watch.observe(root);
    return () => watch.disconnect();
  }, [effectiveView]);
  useEffect(() => {
    const root = previewBody.current;
    if (!root) return;
    root.querySelectorAll("[data-active]").forEach((n) => n.removeAttribute("data-active"));
    if (effectiveView === "preview") return;
    const block = blockAtLine(root, cursorLine);
    if (!block) return;
    block.setAttribute("data-active", "");
    // bring the block into view without the scroll echoing back to the editor
    const scroller = preview.current;
    block.scrollIntoView({ block: "nearest" });
    if (scroller) drive("preview", scroller.scrollTop);
  }, [cursorLine, html, effectiveView]);
  const onPreviewClick = (e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const target = e.target as Element;
    // leave links and controls alone, and never interrupt selecting text to copy it
    if (target.closest("a, button, input, summary, textarea")) return;
    if (!window.getSelection()?.isCollapsed) return;
    const root = previewBody.current;
    const line = root ? lineOfTarget(target, root) : null;
    if (line === null) return;
    if (effectiveView === "preview") {
      // the editor is hidden: bring it back, then place the cursor once it has mounted
      setView(phone ? "editor" : "split");
      setTimeout(() => editor.current?.placeCursor(line), 150);
    } else editor.current?.placeCursor(line);
  };
  const syncPreview = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      patchHtml(el, htmlRef.current);
      anchors.current = undefined; // block heights may have changed
      if (supports("mermaid", profile))
        hydrateDiagrams(el, renderDiagramFor(theme)).catch((e) => console.error(e));
    },
    [profile, theme],
  );
  useLayoutEffect(() => {
    syncPreview(previewBody.current);
    easedDone(); // the update is on screen: how long it took sets the pace of the next
  }, [html, syncPreview, easedDone]);
  // In a draft edited together, a local image this browser does not have is marked, not left as a
  // broken picture. The preview is drawn in pieces and not always in the same step as a render, so
  // this watches the pane instead of running after a render.
  useEffect(() => {
    const root = previewBody.current;
    if (!collabReady || !root) return;
    const mark = () =>
      root
        .querySelectorAll('img[src^="./images/"], img[src^="images/"]')
        .forEach((img) => img.setAttribute("data-unshared", ""));
    mark();
    const watch = new MutationObserver(mark);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [collabReady, effectiveView]);
  const issues = useMemo(
    () => runChecks(deferred, profile, checkConfig).issues,
    [deferred, profile, checkConfig],
  );
  const fixableIssues = issues.filter(canFix);
  const outline = useMemo(() => getOutline(deferred), [deferred]);
  const stats = useMemo(() => getStats(deferred), [deferred]);
  const fm = useMemo(() => splitFrontMatter(content), [content]);

  /* ---------- scroll sync ---------- */
  // The two panes are kept at the same place in the text, line by line (see scroll-map.ts); a
  // plain percentage drifts because code blocks and lists grow at different rates in each pane.
  const anchors = useRef<Anchors | null | undefined>(undefined);
  const getAnchors = () => {
    if (anchors.current === undefined) {
      const root = previewBody.current;
      const scroller = preview.current;
      anchors.current = root && scroller ? buildAnchors(previewBlocks(root, scroller)) : null;
    }
    return anchors.current;
  };
  const onEditorScroll = ({
    line,
    ratio,
    atEnd,
    top,
  }: {
    line: number;
    ratio: number;
    atEnd: boolean;
    top: number;
  }) => {
    if (isEcho("editor", top)) return;
    const el = preview.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    const map = getAnchors();
    el.scrollTop = atEnd ? max : map ? Math.min(max, lineToY(map, line)) : ratio * max;
    drive("preview", el.scrollTop);
  };
  const onPreviewScroll = () => {
    const el = preview.current;
    if (!el || isEcho("preview", el.scrollTop)) return;
    const max = el.scrollHeight - el.clientHeight;
    const map = getAnchors();
    const top =
      max > 0 && el.scrollTop >= max - 1
        ? editor.current?.scrollToRatio(1)
        : map
          ? editor.current?.scrollToLine(yToLine(map, el.scrollTop))
          : editor.current?.scrollToRatio(max > 0 ? el.scrollTop / max : 0);
    if (top !== undefined) drive("editor", top);
  };

  /* ---------- import ---------- */
  /** Creates drafts (with their folders and images) and opens the first one. */
  const importDrafts = async (items: ImportedDoc[]) => {
    if (!items.length) return;
    const known = [...folderNames, ...docs.flatMap((x) => x.folder ?? [])];
    let first: MdDocument | undefined;
    for (const item of items) {
      const folder = resolveFolder(item.folder, known);
      if (folder && !known.includes(folder)) {
        known.push(folder);
        await documentStore.folders.add(folder);
      }
      const titled = deriveTitle(item.content) !== "Untitled";
      const d = await documentStore.create({
        content: item.content,
        images: item.images,
        title: item.title,
        // no heading or title in the text: keep the file's name instead of "Untitled"
        ...(titled ? {} : { name: item.title }),
        folder,
      });
      first ??= d;
    }
    toast.success(
      items.length === 1 ? `Imported ${items[0]!.title}` : `Imported ${items.length} drafts`,
    );
    await refreshList();
    if (first) navigate({ to: "/editor/$docId", params: { docId: first.id } });
  };

  // In a cloud draft an image is uploaded and linked by its public address, so the Markdown works
  // on other platforms too. Anywhere else, or when the upload fails, it stays in the draft.
  const addImages = async (files: File[], alt?: string) => {
    if (!doc) return;
    const hosted = hostingOn && cloudDrafts.linked.has(doc.id);
    const next = { ...doc.images };
    const refs: string[] = [];
    const labelOf = (name: string) =>
      ((files.length === 1 && alt) || name.replace(/\.[a-z0-9]+$/, "")).replace(/[[\]]/g, "\\$&");
    for (const f of files) {
      if (hosted) {
        const sent = await hostFile(f);
        if (sent) {
          refs.push(`![${labelOf(f.name || "image")}](${sent})`);
          continue;
        }
      }
      const data = await compressImage(f);
      const name = safeImageName(f.name || "pasted.png", next);
      next[name] = data;
      refs.push(`![${labelOf(name)}](./images/${name})`);
      if (kb(data) > 500)
        toast.warning(`${name} is ${kb(data)} KB. Large embedded images make the file heavy.`);
      if (collabReady)
        toast.warning("Only you can see this image", {
          id: "live-local-image",
          description:
            hostingOn && cloudOn
              ? "The others in this draft see a broken picture. Host it from the note in the footer, or use an image address."
              : "The others in this draft see a broken picture. Use an image address (a link to the picture) instead.",
        });
    }
    if (Object.keys(next).length !== Object.keys(doc.images).length) update({ images: next });
    editor.current?.insert(refs.join("\n"));
  };

  /** Shrinks and uploads one image; the hosted link, or null (after saying why). */
  const hostFile = async (file: File): Promise<string | null> => {
    try {
      const small = await shrinkImage(file);
      if (!small) {
        toast.error("That image is too large to host", {
          description: "It was added to the draft instead.",
        });
        return null;
      }
      const result = await uploadImage(small);
      if ("image" in result) {
        toast.success(`Image hosted (${Math.max(1, Math.round(result.image.byteSize / 1024))} KB)`);
        return result.image.url;
      }
      toast.error(imageMessage(result.error), {
        description: "It was added to the draft instead.",
      });
    } catch (error) {
      console.error(error);
      toast.error("Couldn't prepare that image for hosting", {
        description: "It was added to the draft instead.",
      });
    }
    return null;
  };

  /** Moves a cloud draft's local images to hosting and points the text at the hosted links. */
  const hostImages = async (d: MdDocument) => {
    const names = Object.keys(d.images).filter((n) => d.content.includes(`images/${n}`));
    const links: Record<string, string> = {};
    for (const name of names) {
      const parsed = dataUriToBytes(d.images[name]!);
      if (!parsed) continue;
      const file = new File([parsed.bytes as BlobPart], name, { type: parsed.mime });
      const url = await hostFile(file);
      if (!url) break; // full or offline: keep the rest as they are
      links[name] = url;
    }
    const done = Object.keys(links).length;
    if (!done) return;
    const images = Object.fromEntries(Object.entries(d.images).filter(([n]) => !(n in links)));
    const next = {
      ...d,
      content: rewriteImageRefs(d.content, links),
      images,
      updatedAt: Date.now(),
    };
    next.title = docTitle(next);
    await documentStore.save(next);
    if (d.id === doc?.id) {
      setDoc(next);
      if (collabReady && collab) collab.replaceText(next.content);
    }
    await refreshList();
    toast.success(`Hosted ${done} image${done === 1 ? "" : "s"}`, {
      description: "The draft now links to them by address. Ctrl/⌘+Z undoes the text change.",
    });
  };

  const onFiles = async (files: File[]) => {
    const zips = files.filter((f) => /\.zip$/i.test(f.name) || f.type === "application/zip");
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    const texts = files.filter(
      (f) =>
        !zips.includes(f) &&
        (/\.(md|markdown|mdown|txt)$/i.test(f.name) || f.type.startsWith("text/")),
    );
    if (imgs.length) await addImages(imgs);
    const found: ImportedDoc[] = [];
    try {
      for (const z of zips) {
        const { docs: inZip, skipped } = parseArchive(
          await readZip(new Uint8Array(await z.arrayBuffer())),
        );
        if (!inZip.length) toast.error(`No Markdown files found in ${z.name}`);
        else if (skipped)
          toast.info(`Skipped ${skipped} file${skipped === 1 ? "" : "s"} that aren't Markdown`);
        found.push(...inZip);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't read that ZIP file");
      return;
    }
    for (const t of texts) {
      const name = t.name.replace(/\.[^.]+$/, "");
      const content = await readFile(t);
      found.push({
        title: deriveTitle(content) === "Untitled" ? name : deriveTitle(content),
        content,
        images: {},
      });
    }
    await importDrafts(found);
    if (!imgs.length && !found.length && !zips.length)
      toast.error("Only Markdown, text, image or ZIP files can be dropped here.");
  };

  /** A picked folder: its Markdown files and the images they use, keeping the folder structure. */
  const onFolder = async (files: File[]) => {
    const wanted = files.filter((f) =>
      /\.(md|markdown|mdown|txt|png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(f.name),
    );
    if (wanted.length > ZIP_LIMITS.entries) {
      toast.error(`That folder has too many files (more than ${ZIP_LIMITS.entries})`);
      return;
    }
    if (wanted.reduce((n, f) => n + f.size, 0) > ZIP_LIMITS.totalBytes) {
      toast.error("That folder is too large to import");
      return;
    }
    const entries: ZipEntry[] = await Promise.all(
      wanted.map(async (f) => ({
        path: f.webkitRelativePath || f.name,
        data: new Uint8Array(await f.arrayBuffer()),
      })),
    );
    const { docs: found } = parseArchive(entries);
    if (!found.length) toast.error("No Markdown files found in that folder");
    await importDrafts(found);
  };

  const onPaste = (e: ClipboardEvent): string | null => {
    const htmlData = e.clipboardData?.getData("text/html");
    if (!htmlData || !/<(p|h[1-6]|li|strong|b|em|a|table|blockquote|pre)[\s>]/i.test(htmlData))
      return null;
    try {
      const md = htmlToMarkdown(htmlData);
      if (!md) return null;
      toast("Converted formatted text to Markdown", {
        description: "Press Ctrl/⌘+Z to undo and paste plain text instead.",
      });
      return md;
    } catch {
      return null;
    }
  };

  /* ---------- export ---------- */
  const out = (selfContained = false) => {
    let md = selfContained ? embedImages(content, images) : content;
    md = normalize ? normalizeMarkdown(md, profile) : finalizeText(md);
    return md;
  };
  const exportAll = async () => {
    const all = libraryDocs;
    const zip = await createZip(
      buildArchive(
        all.map((d) => ({
          title: d.title,
          content: d.content,
          images: d.images,
          folder: d.folder,
        })),
      ),
    );
    download(
      `mdstudio-drafts-${new Date().toISOString().slice(0, 10)}.zip`,
      zip as BlobPart,
      "application/zip",
    );
    toast.success(`Exported ${all.length} draft${all.length === 1 ? "" : "s"}`);
  };
  const fileBase = () => {
    const s = fm.data?.["slug"];
    return typeof s === "string" && s ? slugify(s) : slugify(doc?.title ?? "untitled");
  };
  const hasLocalImages = issues.some((i) => i.rule === "local-image");
  /** Plain exports keep `./images/...` paths, which only mean something inside this draft. */
  const warnLocalImages = () => {
    const n = issues.filter((i) => i.rule === "local-image").length;
    if (!n) return;
    toast.warning(
      `${n} image${n === 1 ? " points" : "s point"} to files that only exist in this draft`,
      {
        id: "export-local-images",
        description:
          "Anywhere else they show as missing. Use the self-contained export, or replace them with image URLs.",
      },
    );
  };
  /** HTML export renders math and diagrams, which load on demand and can fail offline. */
  const exportAsync = (fn: () => Promise<unknown>) =>
    fn().catch((error) => {
      console.error(error);
      toast.error(
        "Couldn't prepare the export. Try again, and check your connection if it includes math or diagrams.",
      );
    });
  const copy = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  };
  // shared by the Export menu and search
  const downloadMd = () => {
    warnLocalImages();
    download(`${fileBase()}.md`, out(), "text/markdown;charset=utf-8");
  };
  const copyMd = () => {
    warnLocalImages();
    void copy(out(), "Markdown");
  };
  const copyHtml = () =>
    exportAsync(async () => {
      const { html } = await renderExportBody(out(true), profile, {});
      await copy(html, "HTML");
    });
  const downloadHtml = () =>
    exportAsync(async () =>
      download(
        `${fileBase()}.html`,
        await standaloneDocument(doc?.title ?? "", out(true), profile, {}),
        "text/html;charset=utf-8",
      ),
    );

  /* ---------- history ---------- */
  const saveVersion = async () => {
    if (!doc) return;
    const rev = await historyStore.save(doc, Date.now(), "manual");
    if (rev) setHistoryVersion((v) => v + 1);
    toast.success(rev ? "Version saved" : "Nothing new to save since the last version");
  };
  const restoreVersion = async (rev: Revision) => {
    if (!doc) return;
    // keep what is being replaced, so a restore can itself be undone
    await historyStore.save(doc, Date.now(), "restore");
    setContent(rev.content);
    setHistoryVersion((v) => v + 1);
    toast.success("Version restored", {
      description: "The text it replaced is in History, in case you want it back.",
    });
  };

  /* ---------- library ---------- */
  const newDoc = async (content = "") => {
    const d = await documentStore.create({ content });
    setMobileLibrary(false);
    navigate({ to: "/editor/$docId", params: { docId: d.id } });
  };
  const duplicate = async (d: MdDocument) => {
    const c = await documentStore.create({ content: d.content, images: d.images, title: d.title });
    setMobileLibrary(false);
    navigate({ to: "/editor/$docId", params: { docId: c.id } });
  };
  const libraryDocs = useMemo(
    () => docs.map((d) => (d.id === doc?.id ? { ...d, ...doc } : d)),
    [docs, doc],
  );
  // drafts other people own are listed apart, under "Shared with you"
  const ownDocs = useMemo(() => libraryDocs.filter((d) => !d.shared), [libraryDocs]);
  /** Applies a library-only change to a draft, on screen or in storage. */
  const patchDraft = async (d: MdDocument, patch: Partial<MdDocument>) => {
    if (d.id === doc?.id) return update(patch);
    const saved = { ...d, ...patch };
    await documentStore.save({ ...saved, title: docTitle(saved) });
    refreshList();
  };
  const rename = (d: MdDocument, name: string) => {
    if (name.trim() === (d.name ?? "").trim()) return;
    return patchDraft(d, { name: name.trim() });
  };
  const move = async (d: MdDocument, folder: string | undefined) => {
    const target = resolveFolder(folder, [...folderNames, ...docs.flatMap((x) => x.folder ?? [])]);
    if (target === d.folder) return;
    if (target) await documentStore.folders.add(target);
    return patchDraft(d, { folder: target });
  };
  const createFolder = async (name: string) => {
    const existing = [...folderNames, ...docs.flatMap((x) => x.folder ?? [])];
    const target = resolveFolder(name, existing);
    if (!target) return;
    if (existing.includes(target)) {
      toast.info(`A folder named “${target}” already exists`);
      return;
    }
    await documentStore.folders.add(target);
    refreshList();
  };
  const [toDelete, setToDelete] = useState<MdDocument | null>(null);
  const [importConfirm, setImportConfirm] = useState<{
    fileName: string;
    existingDocumentId: string;
    resolve: (value: boolean) => void;
  } | null>(null);
  // what is shared or published is the cloud's copy, so it is brought up to date first
  const bringCloudUpToDate = async () => {
    await flush();
    if (account) await syncNow(account.id);
  };
  const flushOnly = async () => {
    await flush();
  };
  // the draft whose share dialog is open
  const [shareChoice, setShareChoice] = useState<MdDocument | null>(null);
  const [shareTarget, setShareTarget] = useState<MdDocument | null>(null);
  const [collabTarget, setCollabTarget] = useState<MdDocument | null>(null);
  // the draft whose publish-to-GitHub dialog is open
  const [publishTarget, setPublishTarget] = useState<MdDocument | null>(null);
  const publishInCloud = !!publishTarget && cloudOn && cloudDrafts.linked.has(publishTarget.id);
  // Back from GitHub after connecting, the dialog the writer left is opened again on its draft.
  useEffect(() => {
    if (!accountLoaded) return;
    let id: string | null = null;
    try {
      id = sessionStorage.getItem(PUBLISH_AFTER_CONNECT);
      if (id) sessionStorage.removeItem(PUBLISH_AFTER_CONNECT);
    } catch {
      return;
    }
    if (!id) return;
    void documentStore.get(id).then((d) => {
      if (!d) return;
      go.current({ to: "/editor/$docId", params: { docId: d.id }, replace: true });
      setPublishTarget(d);
    });
  }, [accountLoaded]);
  // Open a draft that was just imported from Google Drive.
  useEffect(() => {
    const onImported = (event: CustomEvent<{ docId: string }>) => {
      go.current({ to: "/editor/$docId", params: { docId: event.detail.docId }, replace: true });
    };
    window.addEventListener("mdstudio:drive-imported", onImported as EventListener);
    return () => window.removeEventListener("mdstudio:drive-imported", onImported as EventListener);
  }, []);

  const MAX_IMPORT_BYTES = 2_097_152; // 2 MB

  /** Process picked Drive files: download each one and create local drafts.
   *
   * Called from inside the Google Picker callback (via openGoogleDrivePicker),
   * after the user picks files and clicks Select.
   *
   * If a file download fails with 403 (expired/revoked picker token), the stale
   * token is cleared, a fresh token is requested from Google, and the download
   * is retried once.
   */
  const handleImportFromDrive = useCallback(
    async ({ files, token, isCancelled }: Partial<TOnPicked>) => {
      if (isCancelled) {
        toast.info("Google drive file import cancelled");
        return;
      }

      if (!files?.length || !token) {
        return;
      }

      const importable = files.filter((f) => /\.md|\.markdown|\.txt$/i.test(f.name)) || [];

      if (importable.length === 0) {
        const names = files.map((f) => f.name).join(", ");
        toast.error(`No Markdown files selected: ${names}`);
        return;
      }

      let currentToken = token;
      let retried = false;

      let lastDocId: string | undefined;
      const ok: { id: string; title: string }[] = [];
      const failed: Array<{ name: string; error: string }> = [];

      for (const file of importable) {
        toast.info(`Importing ${file.name}...`, { id: file.id });

        let text: string | null = null;

        try {
          text = await downloadFile(file.id, currentToken);
        } catch (err) {
          if (err instanceof DriveError && err.code === "drive_not_connected" && !retried) {
            // Token expired or revoked — clear it, force a fresh one from the server,
            // retry once.
            gdrive.clearPickerAccessToken();
            const newToken = await gdrive.getPickerAccessToken();
            if (!newToken) {
              toast.error("Drive access token expired. Please reconnect Drive and try again.", {
                id: file.id,
              });
              failed.push({ name: file.name, error: "token_expired" });
              continue;
            }
            currentToken = newToken;
            retried = true;
            try {
              text = await downloadFile(file.id, currentToken);
            } catch (retryErr) {
              console.error("[DriveImport] downloadFile retry error: ", {
                id: file.id,
                error: retryErr,
              });
              failed.push({ name: file.name, error: "download_failed" });
              continue;
            }
          } else {
            console.error("[DriveImport] downloadFile error: ", { id: file.id, error: err });
            failed.push({ name: file.name, error: "download_failed" });
            continue;
          }
        }

        if (text === null) {
          failed.push({ name: file.name, error: "download_failed" });
          continue;
        }

        const encoder = new TextEncoder();
        if (encoder.encode(text).length > MAX_IMPORT_BYTES) {
          failed.push({ name: file.name, error: "too_large" });
          continue;
        }

        // Check if this Drive file was already imported for this user.
        const now = Date.now();
        const existing = await gdriveApi.checkDestination(file.id).catch(() => ({
          conflict: false,
        }));

        if (existing.conflict && "existingDocumentId" in existing && existing.existingDocumentId) {
          // Prompt the user to overwrite or skip.
          const overwrite = await new Promise<boolean>((resolve) => {
            setImportConfirm({
              fileName: file.name,
              existingDocumentId: existing.existingDocumentId,
              resolve,
            });
          });

          if (!overwrite) {
            // User chose to skip — nothing written to DB for this file.
            toast.info(`Import skipped for ${file.name}`, { id: file.id });
            continue;
          }

          // Overwrite: replace the existing document's content in place.
          const existingDoc = await documentStore.get(existing.existingDocumentId);
          if (existingDoc) {
            await documentStore.save({
              ...existingDoc,
              content: text,
              updatedAt: now,
            });
            ok.push({ id: existing.existingDocumentId, title: existingDoc.title });
            lastDocId = existing.existingDocumentId;

            // If the user is currently viewing this draft, refresh the editor content.
            // Otherwise navigate to it so the overwrite is visible.
            if (existing.existingDocumentId === docId) {
              const refreshed = await documentStore.get(existing.existingDocumentId);
              if (refreshed) {
                setDoc(refreshed);
                setContent(refreshed.content);
              }
            } else {
              go.current({
                to: "/editor/$docId",
                params: { docId: existing.existingDocumentId },
                replace: true,
              });
            }

            // Refresh the destination row to point to this Drive file.
            await gdriveApi
              .recordDestination({
                documentId: existing.existingDocumentId,
                driveFileId: file.id,
                fileName: file.name,
                ...(file.parentId ? { folderId: file.parentId } : {}),
                ...(file.webViewLink ? { webViewLink: file.webViewLink } : {}),
              })
              .catch(() => {
                // Best effort: overwrite already succeeded locally.
              });
          } else {
            failed.push({ name: file.name, error: "save_failed" });
          }
          continue;
        }

        const id = crypto.randomUUID().slice(0, 8);
        const title = file.name.replace(/\.(md|markdown|txt)$/i, "") || "Untitled";

        try {
          await documentStore.create({
            id,
            content: text,
            title,
            name: title,
            images: {},
            createdAt: now,
            updatedAt: now,
          });
          ok.push({ id, title });
          lastDocId = id;
          // Link the local draft to its source Drive file so deleting the draft
          // cleans up its destination row instead of returning 404.
          await gdriveApi
            .recordDestination({
              documentId: id,
              driveFileId: file.id,
              fileName: file.name,
              ...(file.parentId ? { folderId: file.parentId } : {}),
              ...(file.webViewLink ? { webViewLink: file.webViewLink } : {}),
            })
            .catch(() => {
              // Best effort: import already succeeded locally.
            });
        } catch (err) {
          console.error("[DriveImport] documentStore.create error: ", {
            name: file.name,
            error: err,
          });
          failed.push({ name: file.name, error: "save_failed" });
        }
      }

      if (failed.length) {
        toast.error(
          `${failed.length} of ${importable.length} file(s) didn't import: ${failed
            .map((f) => f.error)
            .join(", ")}`,
        );
      }

      if (ok.length) {
        toast.success(
          ok.length === 1 ? `Imported "${ok[0]!.title}"` : `Imported ${ok.length} drafts`,
        );

        if (lastDocId) {
          void window.dispatchEvent(
            new CustomEvent("mdstudio:drive-imported", { detail: { docId: lastDocId } }),
          );
        }
      } else if (failed.length) {
        toast.error("Import failed. Check the errors above.");
      }
    },
    [gdrive, docId, setContent],
  );

  /** Open the Google Picker. The handleImportFromDrive callback is passed to
   * gdrive.pick() and is triggered inside the picker callback when the user
   * picks files and clicks Select — before the picker resolves.
   */
  const openGoogleDrivePicker = useCallback(async () => {
    const IMPORT_MIME_TYPES = ["text/markdown", "text/plain", "application/markdown"];

    try {
      await gdrive.pick(
        {
          multiselect: true,
          mimeTypes: IMPORT_MIME_TYPES,
        },
        handleImportFromDrive,
      );
    } catch (err) {
      console.error("[DriveImport] openGoogleDrivePicker error: ", err);
      toast.error("Couldn't open Google Drive picker.");
    }
  }, [gdrive, handleImportFromDrive]);

  const shares = useShares();
  const sharedIds = useMemo(() => new Set(shares.byDraft.keys()), [shares.byDraft]);
  const privateIds = useMemo(
    () => new Set([...shares.byDraft].filter(([, s]) => s.access === "people").map(([id]) => id)),
    [shares.byDraft],
  );
  const remove = async (d: MdDocument) => {
    setToDelete(null);
    // an edit still waiting for its autosave must not write the draft back after it is deleted
    if (d.id === docId) pending.current = null;
    // clean up the Drive destination, whether this is a local-only draft or one also synced to the cloud
    // await gdriveApi.removeDestination(d.id).catch(() => {
    //   // best effort: the destination may already be gone or Drive may not be connected
    // });
    // clean up the GitHub publications remembered for this draft, same as Drive above
    // await githubApi.removePublications(d.id).catch(() => {
    //   // best effort: the draft may never have been published, or GitHub may not be connected
    // });
    try {
      await Promise.all([
        // clean up the Drive destination, whether this is a local-only draft or one also synced to the cloud
        gdriveApi.removeDestination(d.id),
        // clean up the GitHub publications, whether this is a local-only draft or one also synced to the cloud
        githubApi.removePublications(d.id),
      ]);
    } catch (_err) {
      // best effort: the destination may already be gone
    }

    await documentStore.remove(d.id);
    historyStore.clear(d.id).catch(console.error);
    const rest = docs.filter((x) => x.id !== d.id);
    // the list must forget it at once: anything that reads it while the page moves on (the
    // example waiting for drafts to arrive) would otherwise send us back to the deleted draft
    setDocs(rest);
    if (d.id === docId) {
      // leave the deleted address for good (replace), so Back cannot return to a missing draft
      go.current({
        to: "/editor/$docId",
        params: { docId: rest[0]?.id ?? NEW_DOC_ID },
        replace: true,
      });
    } else refreshList();
  };

  const renameFolder = async (from: string, name: string) => {
    const target = normalizeFolder(name);
    if (!target) return;
    const lower = (x: string) => x.toLowerCase();
    // another folder with that name (a change of case to this folder's own name is fine)
    const clash = [...folderNames, ...docs.flatMap((x) => x.folder ?? [])].some(
      (f) => lower(f) === lower(target) && lower(f) !== lower(from),
    );
    if (clash) {
      toast.error(`A folder named “${target}” already exists`);
      return;
    }
    await documentStore.renameFolder(from, target);
    // the open draft is held in state and autosaved, so it has to hear about the new name too
    setDoc((d) => (d?.folder?.toLowerCase() === from.toLowerCase() ? { ...d, folder: target } : d));
    refreshList();
  };
  const deleteFolder = async (name: string) => {
    const inside = docs.filter((d) => d.folder === name);
    if (doc && inside.some((d) => d.id === doc.id)) pending.current = null;
    await Promise.all(inside.map((d) => documentStore.remove(d.id)));
    inside.forEach((d) => historyStore.clear(d.id).catch(console.error));
    await documentStore.folders.remove(name);
    if (inside.some((d) => d.id === docId)) {
      const rest = docs.filter((d) => d.folder !== name);
      setDocs(rest);
      go.current({
        to: "/editor/$docId",
        params: { docId: rest[0]?.id ?? NEW_DOC_ID },
        replace: true,
      });
    } else refreshList();
  };

  // Search: the palette reads this page's entries when it searches (filled in below, after the
  // handlers exist), and a draft opened from a match in its text goes to that line once showing.
  const searchEntries = useRef<() => SearchEntry[]>(() => []);
  const jumpTo = useRef<(line: number) => void>(() => {});
  useEffect(() => registerSearchSource("studio", () => searchEntries.current()), []);
  const docLoaded = doc?.id;
  useEffect(() => {
    if (!docLoaded) return;
    const check = () => {
      const line = takeJump(docLoaded);
      if (line) jumpTo.current(line);
    };
    check();
    return onJump(check);
  }, [docLoaded]);

  if (missing)
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">This draft doesn't exist in this browser.</p>
        <Button asChild>
          <Link to="/editor">Open my drafts</Link>
        </Button>
      </div>
    );

  /** Applies a pure insertion command to the current selection. */
  const insert = (fn: (snap: Snapshot) => Edit | null) => () => {
    const e = editor.current;
    if (!e) return;
    const edit = fn(e.getSnapshot());
    if (edit) e.apply(edit);
    else e.focus();
  };
  const openLink = () => {
    const e = editor.current;
    if (!e) return;
    const snap = e.getSnapshot();
    const found = findLinkAt(snap);
    const selected = snap.from === snap.to ? "" : snap.text.slice(snap.from, snap.to);
    setLinkDialog({
      open: true,
      found,
      initial: found
        ? { text: found.text, url: found.url, title: found.title, editing: true }
        : { text: selected, url: "", title: "", editing: false },
    });
  };
  const submitLink = (values: Parameters<typeof insertLink>[1]) => {
    const e = editor.current;
    setLinkDialog((d) => ({ ...d, open: false }));
    if (!e) return;
    const { found } = linkDialog;
    e.apply(
      insertLink(e.getSnapshot(), values, found ? { from: found.from, to: found.to } : undefined),
    );
  };
  const openImage = () => {
    const snap = editor.current?.getSnapshot();
    const selected = snap && snap.from !== snap.to ? snap.text.slice(snap.from, snap.to) : "";
    setImageDialog({ open: true, initialAlt: selected });
  };
  const submitImage = async ({ file, ...values }: ImageSubmit) => {
    setImageDialog((d) => ({ ...d, open: false }));
    if (file) return addImages([file], values.alt);
    insert((snap) => insertImage(snap, values))();
  };

  const errCount = issues.filter((i) => i.severity !== "info").length;
  const activePanel = overlay ? mobilePanel : panel;
  // The drafts and every panel share one pane on the left (on phones and in focus mode they open
  // as a panel over the page instead). A panel takes the pane; closing it gives the pane back to
  // the drafts if they were showing.
  const toggleSide = (p: "drafts" | NonNullable<Panel>) => {
    if (overlay) return p === "drafts" ? setMobileLibrary(true) : setMobilePanel(p);
    if (p !== "drafts") return setPanel(panel === p ? null : p);
    if (panel) {
      setPanel(null);
      setLibrary(true);
    } else setLibrary((v) => !v);
  };
  const sideOpen = !overlay && (panel !== null || library);
  const goToLine = (line: number) => {
    setView("editor");
    setMobilePanel(null);
    setTimeout(() => editor.current?.goToLine(line), 100);
  };

  /* ---------- search ---------- */
  searchEntries.current = () => {
    const cmd = (title: string, run: () => void, keywords = ""): SearchEntry => ({
      id: `studio:${title}`,
      group: "Commands",
      title,
      keywords,
      run,
    });
    const open = (p: NonNullable<Panel>) => (overlay ? setMobilePanel(p) : setPanel(p));
    const cloudDraft = !!doc && inCloud && !doc.shared;
    return [
      cmd("New draft", () => void newDoc(), "create add"),
      cmd("Import files", () => fileInput.current?.click(), "open upload markdown zip"),
      cmd("Import a folder", () => folderInput.current?.click(), "open upload directory"),
      cmd("Download .md", downloadMd, "export markdown file save"),
      cmd("Copy Markdown", copyMd, "export clipboard"),
      cmd("Copy rendered HTML", copyHtml, "export clipboard"),
      cmd("Download standalone .html", downloadHtml, "export html file"),
      cmd("Download all drafts (.zip)", () => exportAsync(exportAll), "export archive backup"),
      cmd("Show the editor only", () => setView("editor"), "view source"),
      cmd("Show editor and preview", () => setView("split"), "view split side by side"),
      cmd("Show the preview only", () => setView("preview"), "view rendered"),
      cmd("Checks", () => open("checks"), "panel portability issues lint"),
      cmd("Outline", () => open("outline"), "panel headings contents"),
      cmd("Front matter", () => open("meta"), "panel metadata yaml"),
      cmd("History", () => open("history"), "panel versions revisions"),
      cmd("Drafts list", () => toggleSide("drafts"), "library sidebar folders"),
      cmd("Focus mode", () => setFocus((f) => !f), "distraction free zen"),
      cmd("Insert link", openLink, "url"),
      cmd("Insert image", () => setImageDialog({ open: true, initialAlt: "" }), "picture"),
      cmd("Insert table", () => setTableDialog(true), "grid"),
      cmd("Save a version", () => void saveVersion(), "history snapshot"),
      cmd("Writing check rules", () => setRulesOpen(true), "checker settings standards"),
      cmd("AI integrations", () => setAiIntegrations(true), "provider model key"),
      cmd("Keyboard shortcuts", () => setShortcuts(true), "keys hotkeys"),
      ...(cloudDraft && doc
        ? [
            cmd("Share", () => setShareTarget(doc), "link review publish"),
            cmd("Edit together", () => setCollabTarget(doc), "collaborate invite live"),
          ]
        : []),
      ...(githubPublish && doc
        ? [cmd("Publish to GitHub", () => setPublishTarget(doc), "commit gist")]
        : []),
      ...outline.map((h): SearchEntry => ({
        id: `heading:${h.line}`,
        group: "Headings",
        title: h.text || "(empty heading)",
        hint: `Line ${h.line}`,
        run: () => goToLine(h.line),
      })),
    ];
  };
  jumpTo.current = goToLine;
  const ownShare = doc ? shares.byDraft.get(doc.id) : undefined;
  const startCompose = (kind: Composing["kind"]) => {
    const snap = editor.current?.getSnapshot();
    if (!snap || snap.from === snap.to)
      return void toast.info("Select some words in the draft first");
    setComposing({ kind, from: snap.from, to: snap.to, text: snap.text.slice(snap.from, snap.to) });
  };
  const submitThread = (c: Composing, body: string, proposed: string) => {
    if (!collab) return "empty";
    const r = collab.threads.add({
      kind: c.kind,
      from: c.from,
      to: c.to,
      body,
      ...(c.kind === "suggestion" && { proposed }),
    });
    if (!r.ok) return r.error;
    setActiveThread(r.id);
    return undefined;
  };
  // one menu for what leaves the studio: publishing too, once the draft is in the cloud
  const canPublish = githubPublish;
  const panelButtons = (
    [
      ["checks", errCount ? AlertTriangle : CheckCircle2, "Checks"],
      ["outline", ListTree, "Outline"],
      ["meta", Tags, "Front matter"],
      ["history", History, "History"],
      // comments belong to a draft that is in the cloud; the panel reads them when it is opened
      // (and the people in a draft edited together comment on its words)
      ...(inCloud || (collab && collabReady)
        ? ([["comments", MessageSquare, "Comments"]] as const)
        : []),
    ] as const
  ).map(([p, Icon, label]) => (
    <Button
      key={p}
      variant={activePanel === p ? "secondary" : "ghost"}
      size="icon"
      className="relative size-10 shrink-0"
      onClick={() => toggleSide(p)}
      aria-label={label}
      aria-pressed={activePanel === p}
      title={label}
    >
      <Icon className="size-4" />
      {p === "checks" && errCount > 0 && (
        <span className="absolute right-0 top-0 rounded-full bg-warning px-1 text-[10px] text-foreground">
          {errCount}
        </span>
      )}
    </Button>
  ));
  const libraryContent = (
    <Library
      docs={ownDocs}
      sharedWithMe={{ rows: sharedRows, onOpen: openSharedRow, onLeave: leaveSharedRow }}
      folders={folderNames}
      activeId={docId}
      onCreateFolder={createFolder}
      onRenameFolder={renameFolder}
      onDeleteFolder={deleteFolder}
      onNew={() => newDoc()}
      onOpen={() => setMobileLibrary(false)}
      onRename={rename}
      onDuplicate={duplicate}
      onDelete={setToDelete}
      onMove={move}
      {...(account && {
        cloud: {
          ids: cloudDrafts.linked,
          limit: cloudDrafts.limit,
          // Until the email is confirmed, trying the cloud opens the dialog that asks for that.
          onAdd: (d: MdDocument) =>
            cloudOn ? void addToCloud(account.id, [d.id]) : askToConfirmEmail(),
          onRemove: (d: MdDocument) => void removeFromCloud(account.id, d.id),
          ...(cloudOn && {
            onShare: (d: MdDocument) => setShareChoice(d),
            shared: sharedIds,
            sharedPrivately: privateIds,
            live: cloudDrafts.live,
          }),
          ...(cloudOn && githubPublish && { onPublish: (d: MdDocument) => setPublishTarget(d) }),
          ...(hostingOn && cloudOn && { onHostImages: (d: MdDocument) => void hostImages(d) }),
        },
      })}
    />
  );
  const panelContent = (
    <div className="flex-1 overflow-y-auto p-3">
      {activePanel === "checks" && (
        <ChecksPanel
          issues={issues}
          onGo={(l) => goToLine(l)}
          onFix={fixIssue}
          fixableCount={fixableIssues.length}
          onFixAll={fixAllIssues}
          onOpenRules={() => setRulesOpen(true)}
        />
      )}
      {activePanel === "outline" &&
        (outline.length ? (
          <ul className="space-y-0.5">
            {outline.map((h, i) => (
              <li key={i}>
                <button
                  className="w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-accent"
                  style={{ paddingLeft: `${(h.depth - 1) * 12 + 8}px` }}
                  onClick={() => goToLine(h.line)}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Add headings to build an outline.</p>
        ))}
      {activePanel === "history" && (
        <HistoryPanel
          revisions={revisions}
          content={content}
          onSave={saveVersion}
          onRestore={restoreVersion}
          {...(cloudRevs &&
            doc &&
            account && {
              cloud: {
                ...cloudRevs,
                onOpen: (r: CloudRevision) => fetchCloudRevision(account.id, doc.id, r),
              },
            })}
        />
      )}
      {activePanel === "comments" && doc && collab && collabReady && (
        <Tabs defaultValue="team">
          {inCloud && (
            <TabsList className="mb-3 grid w-full grid-cols-2">
              <TabsTrigger value="team">Team</TabsTrigger>
              <TabsTrigger value="reviewers">Reviewers</TabsTrigger>
            </TabsList>
          )}
          <TabsContent value="team">
            <LiveComments
              threads={liveThreads}
              actions={collab.threads}
              userId={account?.id ?? ""}
              isOwner={!doc.shared}
              activeId={activeThread}
              canSelect
              onComment={() => startCompose("comment")}
              onSuggest={() => startCompose("suggestion")}
              onGo={(t) => {
                setMobilePanel(null);
                setView("editor");
                setTimeout(() => editor.current?.selectRange(t.from, t.to), 100);
              }}
            />
          </TabsContent>
          {inCloud && (
            <TabsContent value="reviewers">
              <ReviewComments draftId={doc.id} share={ownShare} onGo={goToLine} />
            </TabsContent>
          )}
        </Tabs>
      )}
      {activePanel === "comments" && doc && !(collab && collabReady) && (
        <ReviewComments draftId={doc.id} share={ownShare} onGo={goToLine} />
      )}
      {activePanel === "meta" && (
        <FrontMatterForm
          data={fm.data}
          onChange={(data) => setContent(joinFrontMatter(data, fm.body))}
        />
      )}
    </div>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <div className="studio-shell flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <SiteNotice />
        {/* Top bar */}
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-2 sm:px-3">
          <div className="order-1 flex min-w-0 flex-1 items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="inline-flex md:hidden size-10 shrink-0"
              onClick={() => toggleSide("drafts")}
              aria-label="Toggle drafts"
            >
              <PanelLeft className="size-4" />
            </Button>
            <Logo textClassName="text-base max-md:sr-only sm:text-lg" markClassName="size-6" />
            {/* the page's heading for assistive tech; the preview's own headings follow it */}
            <h1 className="sr-only">{doc?.title ?? "Editor"}</h1>
            <VersionTag className="hidden sm:inline-block" />
            <span className="ml-2 hidden min-w-0 truncate text-sm text-muted-foreground xl:block">
              / {doc?.title ?? "…"}
            </span>
          </div>
          <div className="order-2 flex shrink-0 items-center gap-1 sm:order-3">
            {install && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2 sm:px-3"
                aria-label="Install mdstudio"
                onClick={() => install()}
              >
                <MonitorDown className="size-4" /> <span className="hidden xl:inline">Install</span>
              </Button>
            )}
            <AiWriter
              key={docId}
              content={content}
              onCreate={newDoc}
              onApply={(metadata) => {
                setContent(joinFrontMatter({ ...fm.data, ...metadata }, fm.body));
                if (overlay) setMobilePanel("meta");
                else setPanel("meta");
                toast.success("AI suggestions applied to front matter");
              }}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2 sm:px-3"
                  aria-label="Import Markdown"
                >
                  <Upload className="size-4" /> <span className="hidden lg:inline">Import</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                  <FileUp className="size-4" />
                  <div className="flex flex-col">
                    <span>Files or a ZIP</span>
                    <span className="text-xs text-muted-foreground">
                      Markdown, text, or an exported archive
                    </span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => folderInput.current?.click()}>
                  <FolderUp className="size-4" />
                  <div className="flex flex-col">
                    <span>A folder</span>
                    <span className="text-xs text-muted-foreground">
                      Folders become library folders
                    </span>
                  </div>
                </DropdownMenuItem>
                {googleDrive && gdrive.connected && (
                  <DropdownMenuItem
                    onSelect={() => {
                      void openGoogleDrivePicker();
                    }}
                  >
                    <Drive className="size-4" />
                    <div className="flex flex-col">
                      <span>From Google Drive</span>
                      <span className="text-xs text-muted-foreground">
                        Import Markdown files from Drive
                      </span>
                    </div>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="default"
                  size="sm"
                  className="h-8 px-2 sm:px-3"
                  aria-label={canPublish ? "Publish" : "Export"}
                >
                  {canPublish ? <Send className="size-4" /> : <Download className="size-4" />}
                  <span className="hidden lg:inline">{canPublish ? "Publish" : "Export"}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                {canPublish && doc && (
                  <>
                    <DropdownMenuLabel>Publish</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => setPublishTarget(doc)}>
                      <Github className="size-4" />
                      <div className="flex flex-col">
                        <span>Publish to GitHub</span>
                        <span className="text-xs text-muted-foreground">
                          A commit, a pull request or a gist
                        </span>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuLabel>Markdown</DropdownMenuLabel>
                <DropdownMenuItem onClick={downloadMd}>
                  <Download className="size-4" /> Download .md
                </DropdownMenuItem>
                <DropdownMenuItem onClick={copyMd}>
                  <Copy className="size-4" /> Copy Markdown
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!hasLocalImages}
                  onClick={() =>
                    download(`${fileBase()}.md`, out(true), "text/markdown;charset=utf-8")
                  }
                >
                  <ImageIcon className="size-4" />
                  <div className="flex flex-col">
                    <span>Download self-contained .md</span>
                    <span className="text-xs text-muted-foreground">Images embedded as base64</span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!hasLocalImages}
                  onClick={() => copy(out(true), "Self-contained Markdown")}
                >
                  <Copy className="size-4" /> Copy self-contained Markdown
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>HTML</DropdownMenuLabel>
                <DropdownMenuItem onClick={copyHtml}>
                  <Copy className="size-4" /> Copy rendered HTML
                </DropdownMenuItem>
                <DropdownMenuItem onClick={downloadHtml}>
                  <Download className="size-4" /> Download standalone .html
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>All drafts</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => exportAsync(exportAll)}>
                  <Archive className="size-4" />
                  <div className="flex flex-col">
                    <span>Download all drafts (.zip)</span>
                    <span className="text-xs text-muted-foreground">
                      One Markdown file each, folders kept
                    </span>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <div
                  className="flex items-center justify-between gap-3 px-2 py-2"
                  onClick={(e) => e.preventDefault()}
                >
                  <Label htmlFor="normalize" className="flex flex-col gap-0.5 text-sm font-normal">
                    Normalize on export
                    <span className="text-xs text-muted-foreground">
                      Consistent bullets, fences and emphasis
                    </span>
                  </Label>
                  <Switch id="normalize" checked={normalize} onCheckedChange={chooseNormalize} />
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
            {inCloud && doc && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2 sm:px-3"
                aria-label="Share"
                onClick={() => setShareChoice(doc)}
              >
                <Share2 className="size-4" />
                <span className="hidden lg:inline">Share</span>
              </Button>
            )}
            {/* from 768px these live in the side strip */}
            <SearchButton className="md:hidden" />
            <ThemeToggle className="hidden sm:inline-flex md:hidden" />
            {/* mounted once: it owns its dialogs, so a hidden twin would open them twice */}
            {phone && <AccountMenu />}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".md,.markdown,.mdown,.txt,.zip,text/markdown,text/plain,application/zip"
            multiple
            hidden
            onChange={(e) => {
              onFiles([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <input
            ref={folderInput}
            type="file"
            aria-label="Import a folder"
            // not in the DOM typings yet, but every major browser supports picking a directory
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            hidden
            onChange={(e) => {
              onFolder([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          {/* on a phone this is a second row; from 640px its two parts join the first */}
          <div className="order-3 grid min-w-0 basis-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:contents">
            <Select value={profile} onValueChange={(v) => chooseProfile(v as Profile)}>
              <SelectTrigger
                className="h-10 w-full min-w-0 sm:order-2 sm:h-8 sm:w-44 [&_.text-xs]:hidden"
                aria-label="Target platform"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROFILES.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex shrink-0 items-center gap-1 sm:order-2">
              <div className="flex items-center rounded-md border border-border p-0.5">
                {(
                  [
                    ["editor", FileText],
                    ["split", Columns2],
                    ["preview", Eye],
                  ] as const
                ).map(([v, Icon]) => (
                  <Button
                    key={v}
                    variant={effectiveView === v ? "secondary" : "ghost"}
                    size="icon"
                    className={cn(
                      "size-10 shrink-0 sm:size-8",
                      v === "split" && "hidden md:inline-flex",
                    )}
                    onClick={() => setView(v)}
                    aria-label={`${v} view`}
                    aria-pressed={effectiveView === v}
                    title={`${v} view`}
                  >
                    <Icon className="size-4" />
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* Panel buttons, on the left beside the pane they open */}
          <nav
            aria-label="Panels"
            className="hidden w-12 shrink-0 flex-col items-center gap-1 border-r border-border py-2 md:flex"
          >
            <Button
              variant={library && !panel ? "secondary" : "ghost"}
              size="icon"
              className="size-10 shrink-0"
              onClick={() => toggleSide("drafts")}
              aria-label="Drafts"
              aria-pressed={library && !panel}
              title="Drafts"
            >
              <Files className="size-4" />
            </Button>
            {panelButtons}
            <div className="flex-1" />
            <SearchButton className="size-10 shrink-0" />
            <ThemeToggle className="size-10 shrink-0" />
            <Button asChild variant="ghost" size="icon" className="size-10 shrink-0">
              <Link to="/settings" search={{ tab: "" }} aria-label="Settings" title="Settings">
                <Settings className="size-4" />
              </Link>
            </Button>
            {!phone && <AccountMenu settings={false} menuSide="right" />}
          </nav>
          {/* The left pane: the drafts, or the panel chosen beside it */}
          {sideOpen && (
            <div className="relative flex shrink-0 flex-col" style={{ width: libraryWidth }}>
              {panel ? (
                <aside
                  aria-label={panel === "meta" ? "Front matter" : panel}
                  className="flex min-h-0 flex-1 flex-col border-r border-sidebar-border bg-sidebar"
                >
                  <div className="border-b border-border px-4 py-3 font-display text-base font-semibold capitalize">
                    {panel === "meta" ? "Front matter" : panel}
                  </div>
                  {panelContent}
                </aside>
              ) : (
                libraryContent
              )}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize drafts pane"
                aria-valuemin={LIBRARY_WIDTH.min}
                aria-valuemax={LIBRARY_WIDTH.max}
                aria-valuenow={libraryWidth}
                tabIndex={0}
                className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-ring/40 focus-visible:bg-ring/60 focus-visible:outline-none active:bg-ring/60"
                onPointerDown={(e) => {
                  e.preventDefault();
                  const el = e.currentTarget;
                  el.setPointerCapture(e.pointerId);
                  const left = el.parentElement?.getBoundingClientRect().left ?? 0;
                  const move = (ev: PointerEvent) => resizeLibrary(ev.clientX - left, false);
                  const up = (ev: PointerEvent) => {
                    el.removeEventListener("pointermove", move);
                    el.removeEventListener("pointerup", up);
                    el.removeEventListener("pointercancel", up);
                    resizeLibrary(ev.clientX - left);
                  };
                  el.addEventListener("pointermove", move);
                  el.addEventListener("pointerup", up);
                  el.addEventListener("pointercancel", up);
                }}
                onDoubleClick={() => resizeLibrary(LIBRARY_WIDTH.default)}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 48 : 16;
                  if (e.key === "ArrowLeft") resizeLibrary(libraryWidth - step);
                  else if (e.key === "ArrowRight") resizeLibrary(libraryWidth + step);
                  else if (e.key === "Home") resizeLibrary(LIBRARY_WIDTH.min);
                  else if (e.key === "End") resizeLibrary(LIBRARY_WIDTH.max);
                  else return;
                  e.preventDefault();
                }}
              />
            </div>
          )}

          {/* Editor + preview */}
          <main className="flex min-w-0 flex-1 flex-col">
            {effectiveView !== "preview" && (
              <EditorToolbar
                ref={toolbar}
                editor={editor}
                ctx={ctx}
                profile={profile}
                onOpenLink={openLink}
                onOpenImage={openImage}
                onOpenTable={() => setTableDialog(true)}
                onOpenShortcuts={() => setShortcuts(true)}
                onAiAction={startAi}
                onAiIntegrations={() => setAiIntegrations(true)}
                focus={focus}
                onToggleFocus={() => setFocus((f) => !f)}
              />
            )}
            <div className="flex min-h-0 flex-1">
              {effectiveView !== "preview" && (
                <section
                  className={cn(
                    "min-w-0 bg-paper",
                    effectiveView === "split" ? "w-1/2 border-r border-border" : "flex-1",
                  )}
                >
                  {doc && (
                    <ClientOnly fallback={<EditorFallback />}>
                      <Suspense fallback={<EditorFallback />}>
                        <MarkdownEditor
                          // a live draft gets its own editor, bound to the shared text
                          key={
                            waiting
                              ? `wait:${doc.id}`
                              : collabReady && collab
                                ? `live:${doc.id}`
                                : "solo"
                          }
                          ref={editor}
                          value={content}
                          {...(collabReady && collab && !waiting ? { collab } : {})}
                          // (a shared draft that cannot be live right now is only shown)
                          readOnly={waiting || (!!doc.shared && !liveTarget)}
                          onChange={collabReady && !waiting ? noop : setContent}
                          onScroll={onEditorScroll}
                          onPaste={onPaste}
                          onFiles={onFiles}
                          onContext={setCtx}
                          onLinkShortcut={openLink}
                          onFocusToolbar={() => toolbar.current?.focus()}
                          onShowShortcuts={() => setShortcuts(true)}
                          onCursorLine={setCursorLine}
                          onSelectionRect={setSelRect}
                        />
                      </Suspense>
                    </ClientOnly>
                  )}
                </section>
              )}
              {effectiveView !== "editor" && (
                <section
                  ref={preview}
                  onScroll={onPreviewScroll}
                  className={cn(
                    "relative min-w-0 overflow-y-auto",
                    effectiveView === "split" ? "w-1/2" : "flex-1",
                  )}
                >
                  <article
                    onClick={onPreviewClick}
                    ref={(el) => {
                      previewBody.current = el;
                      syncPreview(el); // the pane is created fresh when switching views
                    }}
                    className="md-preview mx-auto max-w-180 px-4 py-5 sm:px-8 sm:py-8"
                  />
                </section>
              )}
            </div>
            <footer className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-1 text-xs text-muted-foreground">
              <span>{stats.words.toLocaleString()} words</span>
              <span>{stats.minutes} min read</span>
              <span>{Object.keys(images).length} images</span>
              {!online && <span>Offline, your drafts are still saved here</span>}
              {liveTarget && <CollabStatus state={collabState} waiting={waiting} />}
              {imageNotes.mine && (
                <button
                  type="button"
                  data-testid="local-images-note"
                  className="text-warning underline-offset-2 hover:underline"
                  onClick={() => setImagesDialog("mine")}
                >
                  {imageNotes.mine.label}
                </button>
              )}
              {imageNotes.missing && (
                <button
                  type="button"
                  data-testid="missing-images-note"
                  className="underline-offset-2 hover:underline"
                  onClick={() => setImagesDialog("missing")}
                >
                  {imageNotes.missing.label}
                </button>
              )}
              {account && syncStatus.state !== "idle" && (
                <span
                  data-testid="sync-status"
                  className={cn("ml-auto", syncStatus.state === "error" && "text-destructive")}
                >
                  {syncLabel(syncStatus)}
                </span>
              )}
              <span
                role="status"
                className={cn(
                  account && syncStatus.state !== "idle" ? "" : "ml-auto",
                  saveState === "error" && "text-destructive",
                )}
              >
                {saveState === "saving"
                  ? "Saving…"
                  : saveState === "error"
                    ? "Not saved"
                    : "Saved in this browser"}
              </span>
              <span className="hidden md:inline">
                {PROFILES.find((p) => p.id === profile)?.label}
              </span>
            </footer>
          </main>
        </div>
        <nav
          aria-label="Document panels"
          className="flex shrink-0 items-center justify-around border-t border-border pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          {panelButtons}
        </nav>
        <ShareChooser
          open={shareChoice !== null}
          onOpenChange={(open) => !open && setShareChoice(null)}
          onReview={() => {
            if (shareChoice) setShareTarget(shareChoice);
            setShareChoice(null);
          }}
          onEdit={() => {
            if (shareChoice) setCollabTarget(shareChoice);
            setShareChoice(null);
          }}
        />
        <ShareDialog
          draft={shareTarget && doc && shareTarget.id === doc.id ? doc : shareTarget}
          open={shareTarget !== null}
          onOpenChange={(open) => !open && setShareTarget(null)}
          beforePublish={bringCloudUpToDate}
        />
        <CollabDialog
          draft={collabTarget && doc && collabTarget.id === doc.id ? doc : collabTarget}
          open={collabTarget !== null}
          onOpenChange={(open) => !open && setCollabTarget(null)}
          beforeStart={bringCloudUpToDate}
          beforeStop={async () => {
            // the comments live in the room and go with it: the open ones are kept as text
            const notes = collab && collabTarget?.id === doc?.id ? collab.exportNotes() : "";
            if (collab && doc && notes)
              await historyStore.save(
                { id: doc.id, title: doc.title, content: collab.text() + notes },
                Date.now(),
                "manual",
              );
          }}
        />
        {publishTarget !== null && (
          <PublishDialog
            draft={publishTarget && doc && publishTarget.id === doc.id ? doc : publishTarget}
            open={publishTarget !== null}
            onOpenChange={(open) => !open && setPublishTarget(null)}
            beforePublish={publishInCloud ? bringCloudUpToDate : flushOnly}
            inCloud={publishInCloud}
            config={checkConfig}
          />
        )}
        <Dialog open={toDelete !== null} onOpenChange={(open) => !open && setToDelete(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete this draft?</DialogTitle>
              <DialogDescription>
                “{toDelete?.title}” will be removed from this browser. This can't be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setToDelete(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => toDelete && remove(toDelete)}>
                Delete draft
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <LinkDialog
          open={linkDialog.open}
          initial={linkDialog.initial}
          onOpenChange={(open) => setLinkDialog((d) => ({ ...d, open }))}
          onSubmit={submitLink}
          returnFocus={() => editor.current?.focus()}
        />
        <ImageDialog
          open={imageDialog.open}
          initialAlt={imageDialog.initialAlt}
          onOpenChange={(open) => setImageDialog((d) => ({ ...d, open }))}
          onSubmit={submitImage}
          returnFocus={() => editor.current?.focus()}
        />
        <RulesDialog
          open={rulesOpen}
          onOpenChange={setRulesOpen}
          config={checkConfig}
          onChange={chooseCheckConfig}
        />
        {selRect && !aiEdit && collab && collabReady && (
          <div
            className="fixed z-40 hidden gap-1 md:flex"
            style={{
              left: Math.max(8, Math.min(selRect.x + 52, window.innerWidth - 220)),
              top: selRect.top > 48 ? selRect.top - 36 : selRect.bottom + 6,
            }}
          >
            <Button
              size="sm"
              variant="secondary"
              className="h-7 gap-1 px-2 shadow-md"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => startCompose("comment")}
              aria-label="Comment on the selection"
            >
              <MessageSquarePlus className="size-3.5" /> Comment
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="h-7 gap-1 px-2 shadow-md"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => startCompose("suggestion")}
              aria-label="Suggest an edit for the selection"
            >
              <PencilLine className="size-3.5" /> Suggest
            </Button>
          </div>
        )}
        {selRect && !aiEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="secondary"
                className="fixed z-40 hidden h-7 gap-1 px-2 shadow-md md:inline-flex"
                style={{
                  left: Math.max(8, Math.min(selRect.x, window.innerWidth - 80)),
                  top: selRect.top > 48 ? selRect.top - 36 : selRect.bottom + 6,
                }}
                onMouseDown={(e) => e.preventDefault()}
                aria-label="AI actions on the selection"
              >
                <Sparkles className="size-3.5" /> AI
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <AiMenuItems onPick={startAi} onIntegrations={() => setAiIntegrations(true)} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <LocalImagesDialog
          note={imagesDialog ? imageNotes[imagesDialog] : null}
          names={imagesDialog ? localImages[imagesDialog] : []}
          onClose={() => setImagesDialog(null)}
          {...(hostingOn && cloudOn && doc && imagesDialog === "mine"
            ? { onHost: () => hostImages(doc) }
            : {})}
        />
        <ThreadDialog
          composing={composing}
          onClose={() => setComposing(null)}
          onSubmit={submitThread}
        />
        <AiEditDialog
          edit={aiEdit}
          profile={profile}
          checkConfig={checkConfig}
          onClose={() => setAiEdit(null)}
          onAccept={acceptAi}
        />
        <AiBulkFixDialog
          state={bulkFix}
          profile={profile}
          checkConfig={checkConfig}
          onClose={() => setBulkFix(null)}
          onAccept={acceptBulkFix}
        />
        <AiIntegrationsDialog open={aiIntegrations} onOpenChange={setAiIntegrations} />
        <ShortcutsDialog
          open={shortcuts}
          onOpenChange={setShortcuts}
          returnFocus={() => editor.current?.focus()}
        />
        <TableDialog
          open={tableDialog}
          onOpenChange={setTableDialog}
          onSubmit={({ rows, cols }) => {
            setTableDialog(false);
            insert((snap) => insertTable(snap, rows, cols))();
          }}
          returnFocus={() => editor.current?.focus()}
        />
        <Sheet open={(compact || focus) && mobileLibrary} onOpenChange={setMobileLibrary}>
          <SheetContent
            side="left"
            className="flex h-dvh w-[min(90vw,360px)] flex-col gap-0 p-0"
            aria-describedby={undefined}
            // in focus mode, closing the list puts the cursor back where the writing is
            onCloseAutoFocus={(e) => {
              if (!focus) return;
              e.preventDefault();
              editor.current?.focus();
            }}
          >
            <SheetTitle className="border-b border-border px-4 py-4">Your drafts</SheetTitle>
            {libraryContent}
          </SheetContent>
        </Sheet>
        <Sheet
          open={overlay && mobilePanel !== null}
          onOpenChange={(open) => {
            if (!open) setMobilePanel(null);
          }}
        >
          <SheetContent
            side="left"
            className="flex h-dvh w-[min(92vw,380px)] flex-col gap-0 p-0"
            aria-describedby={undefined}
            // in focus mode, closing a panel puts the cursor back where the writing is
            onCloseAutoFocus={(e) => {
              if (!focus) return;
              e.preventDefault();
              editor.current?.focus();
            }}
          >
            <SheetTitle className="border-b border-border px-4 py-4 capitalize">
              {mobilePanel === "meta" ? "Front matter" : mobilePanel}
            </SheetTitle>
            {panelContent}
          </SheetContent>
        </Sheet>
      </div>
      {importConfirm && (
        <DriveImportConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setImportConfirm(null);
          }}
          fileName={importConfirm.fileName}
          onConfirm={() => {
            importConfirm.resolve(true);
          }}
          onCancel={() => {
            importConfirm.resolve(false);
          }}
        />
      )}
    </TooltipProvider>
  );
}

function EditorFallback() {
  return <div className="p-6 font-mono text-sm text-muted-foreground">Loading editor…</div>;
}

function ChecksPanel({
  issues,
  onGo,
  onFix,
  fixableCount,
  onFixAll,
  onOpenRules,
}: {
  issues: Issue[];
  onGo: (l: number) => void;
  onFix: (issue: Issue) => void;
  fixableCount: number;
  onFixAll: () => void;
  onOpenRules: () => void;
}) {
  const rules = (
    <>
      {fixableCount > 0 && (
        <Button variant="outline" size="sm" className="w-full" onClick={onFixAll}>
          <Sparkles className="size-4" /> Fix all with AI ({fixableCount})
        </Button>
      )}
      <Button variant="outline" size="sm" className="w-full" onClick={onOpenRules}>
        <SlidersHorizontal className="size-4" /> Rules
      </Button>
    </>
  );
  if (!issues.length)
    return (
      <div className="space-y-3">
        {rules}
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <CheckCircle2 className="size-8 text-primary" />
          <p className="text-sm font-medium">Portable</p>
          <p className="text-xs text-muted-foreground">
            Nothing here should render differently on your target platform.
          </p>
        </div>
      </div>
    );
  return (
    <div className="space-y-3">
      {rules}
      <ul className="space-y-2">
        {issues.map((i, k) => {
          const Icon =
            i.severity === "error" ? CircleAlert : i.severity === "warning" ? AlertTriangle : Info;
          return (
            <li key={k} className="rounded-md border border-border bg-card">
              <button
                onClick={() => onGo(i.line)}
                className="flex w-full gap-2 rounded-md p-2.5 text-left hover:bg-accent"
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    i.severity === "error"
                      ? "text-destructive"
                      : i.severity === "warning"
                        ? "text-warning"
                        : "text-info",
                  )}
                />
                <span className="text-sm/snug">
                  <span className="mr-1 font-mono text-xs text-muted-foreground">L{i.line}</span>
                  {i.message}
                  {i.group && (
                    <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {i.group === "custom" ? "yours" : "standard"} · {i.rule}
                    </span>
                  )}
                </span>
              </button>
              {canFix(i) && (
                <div className="px-2.5 pb-2.5 pl-9">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => onFix(i)}
                  >
                    <Sparkles className="size-3.5" />
                    {i.rule === "missing-alt" ? "Suggest alt text" : "Fix with AI"}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FrontMatterForm({
  data,
  onChange,
}: {
  data: Record<string, unknown> | null;
  onChange: (d: Record<string, unknown> | null) => void;
}) {
  if (!data)
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>
          Blog platforms and static site generators read a YAML block at the top of the file for the
          title, tags and more.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange({ title: "Untitled post", date: new Date().toISOString().slice(0, 10) })
          }
        >
          Add front matter
        </Button>
      </div>
    );
  const str = (k: string) =>
    typeof data[k] === "string" || typeof data[k] === "number"
      ? String(data[k])
      : data[k] instanceof Date
        ? (data[k] as Date).toISOString().slice(0, 10)
        : "";
  const set = (k: string, v: unknown) => onChange({ ...data, [k]: v });
  const badCanonical = str("canonical_url") !== "" && !isHttpUrl(str("canonical_url"));
  const tags = Array.isArray(data["tags"]) ? (data["tags"] as unknown[]).join(", ") : str("tags");
  return (
    <div className="space-y-3">
      {(["title", "slug", "date", "cover"] as const).map((k) => (
        <div key={k} className="space-y-1">
          <Label htmlFor={`fm-${k}`} className="capitalize">
            {k === "cover" ? "Cover image URL" : k}
          </Label>
          <Input
            id={`fm-${k}`}
            type={k === "date" ? "date" : "text"}
            value={str(k)}
            onChange={(e) => set(k, e.target.value)}
          />
        </div>
      ))}
      <div className="space-y-1">
        <Label htmlFor="fm-canonical">Canonical URL</Label>
        <Input
          id="fm-canonical"
          type="url"
          placeholder="https://example.com/original-post"
          value={str("canonical_url")}
          aria-invalid={badCanonical}
          aria-describedby="fm-canonical-hint"
          onChange={(e) => set("canonical_url", e.target.value)}
        />
        <p
          id="fm-canonical-hint"
          className={cn("text-xs", badCanonical ? "text-destructive" : "text-muted-foreground")}
        >
          {badCanonical
            ? "Use a full http(s) address."
            : "Where the post was first published, for cross-posting (dev.to reads canonical_url)."}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="fm-draft">Draft</Label>
        <Switch
          id="fm-draft"
          checked={data["draft"] === true}
          onCheckedChange={(on) => set("draft", on ? true : undefined)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="fm-description">Description</Label>
        <Textarea
          id="fm-description"
          rows={3}
          value={str("description")}
          onChange={(e) => set("description", e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="fm-tags">Tags</Label>
        <Input
          id="fm-tags"
          placeholder="markdown, writing"
          defaultValue={tags}
          onBlur={(e) =>
            set(
              "tags",
              e.target.value
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean),
            )
          }
        />
        <p className="text-xs text-muted-foreground">Comma separated</p>
      </div>
      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => onChange(null)}>
        Remove front matter
      </Button>
    </div>
  );
}
