// Client-side Google Picker integration.
//
// mdstudio uses drive.file scope, which only grants access to:
// 1. Files mdstudio itself creates, and
// 2. Files/folders the user explicitly picks via the Google Picker.
//
// The Picker access token is minted by mdstudio's server (using its sealed
// refresh token) and lives in memory only — it is never persisted to
// localStorage. All Drive API calls for picker-selected files go directly
// from the browser to www.googleapis.com (CORS-enabled).
//
// Requires two Google Cloud Console credentials:
//   GDRIVE_CLIENT_ID  (OAuth 2.0 client ID — for initCodeClient connect)
//   GDRIVE_API_KEY    (API key — enables the Picker API; setDeveloperKey)
//
// Connect flow (replaces server-redirect OAuth):
//   1. Client calls initCodeClient() → requestCode()
//   2. Google consent popup returns authorization code
//   3. Client POSTs code to /api/gdrive/connect
//   4. Server exchanges + seals tokens, binds to userId
//
// Token minting:
//   Client GET /api/gdrive/token → server mints fresh access token from
//   sealed refresh token → client uses it for Picker setOAuthToken().

import type { GDrivePickerFile, GDrivePickerFolder } from "./protocol";

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gapi?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    google?: any;
  }
}

const PICKER_TOKEN_KEY = "mdstudio-gdrive-picker-token";
const PICKER_TOKEN_EXPIRY_KEY = "mdstudio-gdrive-picker-token-expiry";

/** 5-minute safety buffer before token expiry. */
const SAFETY_BUFFER_MS = 5 * 60 * 1000;

/** Scopes requested by the Picker: drive.file only. */
const PICKER_SCOPE = "https://www.googleapis.com/auth/drive.file";

/** Where the Google APIs JS client lives. */
const GAPI_URL = "https://apis.google.com/js/api.js";

/** Where Google Identity Services lives (for token client auth). */
const GIS_URL = "https://accounts.google.com/gsi/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let gapi: any = null;
let pickerLoadPromise: Promise<void> | null = null;
let authLoadPromise: Promise<void> | null = null;

/** The API key, set from the server status endpoint. */
let apiKey: string | null = null;
/** The OAuth client ID, set from the server status endpoint. */
let clientId: string | null = null;

/** The code client for initCodeClient connect flow. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let codeClient: any = null;

export function configure(keys: { apiKey: string; clientId: string }): void {
  apiKey = keys.apiKey;
  clientId = keys.clientId;
}

export function getApiKey(): string | null {
  return apiKey;
}

export function getClientId(): string | null {
  return clientId;
}

export function getPickerToken(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  const expiryRaw = sessionStorage.getItem(PICKER_TOKEN_EXPIRY_KEY);
  const expiry = expiryRaw ? Number(expiryRaw) : 0;
  // If token is expired or within the safety buffer, treat as missing.
  if (Date.now() + SAFETY_BUFFER_MS >= expiry) {
    clearPickerToken();
    return null;
  }
  return sessionStorage.getItem(PICKER_TOKEN_KEY);
}

export function setPickerToken(token: string, expiresInSeconds?: number): void {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(PICKER_TOKEN_KEY, token);
  if (expiresInSeconds) {
    const expiry = Date.now() + expiresInSeconds * 1000;
    sessionStorage.setItem(PICKER_TOKEN_EXPIRY_KEY, String(expiry));
  }
}

export function clearPickerToken(): void {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(PICKER_TOKEN_KEY);
  sessionStorage.removeItem(PICKER_TOKEN_EXPIRY_KEY);
}

/** Get a fresh access token for the Picker (standalone, usable outside React).
 *
 * Tries the cached sessionStorage token first (with 5-minute safety buffer).
 * If missing or expired, asks the server to mint a fresh one from the sealed
 * refresh token.
 */
export async function getPickerAccessToken(): Promise<string | null> {
  const cached = getPickerToken();
  if (cached) return cached;

  try {
    // Dynamic import keeps the picker → api dependency one-way at load time.
    const { gdriveApi } = await import("./api");
    const { accessToken, expiresIn } = await gdriveApi.mintToken();
    if (accessToken) {
      setPickerToken(accessToken, expiresIn);
      return accessToken;
    }
  } catch {
    // Fall through to null
  }

  return null;
}

/** Whether we're running in a browser (not SSR). */
function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** Dynamically load a script and return a promise that resolves when ready. */
function loadScript(src: string): Promise<void> {
  return new Promise((resolve, _reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => resolve(), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
}

/** Load gapi.js and the Picker API. */
async function loadPickerApi(): Promise<void> {
  if (!isBrowser()) throw new Error("Picker is browser-only");
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = (async () => {
    await loadScript(GAPI_URL);
    await new Promise<void>((resolve) => {
      const check = () => {
        if (typeof window.gapi !== "undefined") {
          resolve();
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    });
    gapi = window.gapi;
    await new Promise<void>((resolve, _reject) => {
      gapi.load("picker", {
        callback: () => resolve(),
        onerror: () => resolve(),
      });
    });
  })();

  return pickerLoadPromise;
}

/** Load Google Identity Services for token-based auth. */
async function loadGis(): Promise<void> {
  if (!isBrowser()) throw new Error("GIS is browser-only");
  if (authLoadPromise) return authLoadPromise;

  authLoadPromise = (async () => {
    await loadScript(GIS_URL);
    await new Promise<void>((resolve) => {
      const check = () => {
        if (typeof window.google !== "undefined" && window.google.accounts?.oauth2) {
          resolve();
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    });
  })();

  return authLoadPromise;
}

/** Initialize the Code Client (initCodeClient) for server-side code exchange.
 *
 * Returns a promise that resolves with the authorization code when the user
 * completes the Google consent popup. Rejects on error or cancellation.
 */
export async function requestCode(clientIdParam: string): Promise<string> {
  await loadGis();

  return new Promise((resolve, reject) => {
    const tryRequest = () => {
      codeClient = window.google.accounts.oauth2.initCodeClient({
        client_id: clientIdParam,
        scope: PICKER_SCOPE,
        ux_mode: "popup",
        select_account: true,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        callback: (response: any) => {
          if (response.error) {
            reject(new Error(response.error));
          } else if (response.code) {
            resolve(response.code);
          } else {
            reject(new Error("No authorization code received"));
          }
        },
      });

      codeClient.requestCode();
    };
    tryRequest();
  });
}

export type TOnPicked = {
  files: GDrivePickerFile[];
  folders: GDrivePickerFolder[];
  token: string;
  isCancelled?: boolean;
};

/**
 * Build the Google Picker `setCallback` handler plus the promise it resolves.
 *
 * The Picker API is callback-based (`setCallback` is fire-and-forget)
 */
function makePickerCallback(
  accessToken: string,
  onPicked?: ({ files, folders, token }: TOnPicked) => Promise<void>,
): // eslint-disable-next-line @typescript-eslint/no-explicit-any
(data: any) => Promise<{ files: GDrivePickerFile[]; folders: GDrivePickerFolder[] } | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (data: any) => {
    try {
      const picked =
        data.action === window.google.picker?.Action?.PICKED || data.action === "picked";
      const loaded =
        data.action === window.google.picker?.Action?.LOADED || data.action === "loaded";
      const canceled =
        data.action === window.google.picker?.Action?.CANCEL || data.action === "cancel";

      if (canceled) {
        onPicked?.({ files: [], folders: [], token: accessToken, isCancelled: true });
        return null;
      }

      if (loaded) {
        return null;
      }

      if (picked) {
        const files: GDrivePickerFile[] = [];
        const folders: GDrivePickerFolder[] = [];
        for (const doc of data.docs ?? []) {
          if (doc.type === "folder") {
            folders.push({ id: doc.id, name: doc.name });
          } else {
            files.push({
              id: doc.id,
              name: doc.name,
              mimeType: doc.mimeType,
              parentId: doc.parentId,
              webViewLink: doc.url,
            });
          }
        }

        // Run the caller's save/import logic before resolving, so the picked
        // files/folders are handled while the picker callback context is alive.
        if (onPicked) {
          await onPicked({ files, folders, token: accessToken });
        }

        return { files, folders };
      } else {
        return null;
      }
    } catch (err) {
      throw new Error(
        `Picker callback failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };
}

/** Open the Google Picker dialog.
 *
 * `accessToken` is a fresh token minted by mdstudio's server (via /api/gdrive/token).
 *
 * If `onPicked` is provided, it is called inside the picker callback when the
 * user selects files/folders, with the picked files and the access token.
 */
export async function openPicker(
  options: {
    /** Allow selecting multiple files. Default false. */
    multiselect?: boolean;
    /** Allow selecting folders. Default false. */
    selectFolders?: boolean;
    /** MIME types to filter (e.g. ["text/markdown", "text/plain"]). Default shows text files. */
    mimeTypes?: string[];
  },
  accessToken: string,
  /** Called when the user picks files/folders, before the picker resolves. */
  onPicked?: ({ files, folders, token }: Partial<TOnPicked>) => Promise<void>,
) {
  if (!isBrowser()) {
    return;
  }
  if (!apiKey || !clientId) {
    throw new Error("Picker not configured: missing API key or client ID");
  }

  await loadPickerApi();

  const callback = makePickerCallback(accessToken, onPicked);

  const builder = new window.google.picker.PickerBuilder()
    .setDeveloperKey(apiKey)
    .setOAuthToken(accessToken)
    .setOrigin(window.location.origin)
    .setCallback(callback);

  if (options.selectFolders) {
    builder.enableFeature(window.google.picker.Feature.SUPPORT_DRIVE_FOLDERS);
    builder.addView(
      new window.google.picker.DocsView(window.google.picker.ViewId.FOLDERS)
        .setMimeTypes("application/vnd.google-apps.folder")
        .setSelectFolderEnabled(true),
    );
    builder.setSelectableMimeTypes("application/vnd.google-apps.folder");
  } else {
    // Files only — add a DOCS view with MIME type filtering so users
    // can navigate any folder depth and pick only supported Markdown files.
    const view = new window.google.picker.DocsView(window.google.picker.ViewId.DOCS);

    if (options.mimeTypes && options.mimeTypes.length > 0) {
      const allowedTypes = [...options.mimeTypes, "application/vnd.google-apps.folder"];
      view.setMimeTypes(allowedTypes.join(","));
    }

    // Force the layout to treat 'root' or a specific folder ID as the starting point
    view.setParent("root");

    builder.addView(view).enableFeature(window.google.picker.Feature.NAV_HIDDEN);
  }

  if (options.multiselect) {
    builder.enableFeature(window.google.picker.Feature.MULTISELECT_ENABLED);
  }

  builder.setTitle("Select from Google Drive");
  builder.build().setVisible(true);
}
