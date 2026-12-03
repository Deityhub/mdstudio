// Google Drive v3 API calls. All go through mdstudio's server; the browser never holds a Drive
// token. OAuth connects at Google, the refresh/access token is sealed (AES-GCM, bound to userId)
// and stored in `google_drive_connections.token_sealed`, then opened here per call.
import { getEnv } from "../env";

export type GDriveUrls = { api: string };
export type GDriveApp = { clientId: string; clientSecret: string };

export const gdriveUrls = (request: Request): GDriveUrls => ({
  api: getEnv(request, "GDRIVE_URL")?.replace(/\/$/, "") ?? "https://www.googleapis.com/drive/v3",
});

/** Scopes asked when connecting: full Drive access to create, edit, and read files. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
export const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

export type GDriveToken = { accessToken: string; refreshToken?: string };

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

const isFolder = (mimeType: string) => mimeType === "application/vnd.google-apps.folder";

/** Trades the one-time code for an access (+ optional refresh) token and the scopes granted. */
export async function exchangeCode(
  app: GDriveApp,
  input: { code: string; verifier: string; redirectUri: string },
  fetchFn: typeof fetch,
): Promise<{ token: GDriveToken; scope: string } | null> {
  const res = await fetchFn(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    access_token?: unknown;
    refresh_token?: unknown;
    scope?: unknown;
  };
  if (typeof body.access_token !== "string") return null;
  const token: GDriveToken = {
    accessToken: body.access_token,
    ...(typeof body.refresh_token === "string" && { refreshToken: body.refresh_token }),
  };
  const scope = typeof body.scope === "string" ? body.scope : "";
  return {
    token,
    scope: scope
      .split(/[,\s]+/)
      .filter(Boolean)
      .join(" "),
  };
}

/** Refreshes an expired access token using a stored refresh token. */
export async function refreshAccessToken(
  app: GDriveApp,
  token: GDriveToken,
  fetchFn: typeof fetch,
): Promise<GDriveToken | null> {
  if (!token.refreshToken) return null;
  const res = await fetchFn(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      refresh_token: token.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { access_token?: unknown };
  if (typeof body.access_token !== "string") return null;
  return { accessToken: body.access_token, refreshToken: token.refreshToken };
}

/** Who Drive says the connected account is (id + email), via `about.get`. */
export async function driveAbout(
  accessToken: string,
  fetchFn: typeof fetch,
  urls: GDriveUrls,
): Promise<{ id: string; email: string } | null> {
  const res = await fetchFn(`${urls.api}/about?fields=user(permissionId,emailAddress)`, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { user?: { permissionId?: unknown; emailAddress?: unknown } };
  if (typeof body.user?.permissionId !== "string") return null;
  return {
    id: body.user.permissionId,
    email: typeof body.user.emailAddress === "string" ? body.user.emailAddress : "",
  };
}

/** List files/folders in a folder (or My Drive root when folderId is "root"). */
export async function listFiles(
  accessToken: string,
  fetchFn: typeof fetch,
  urls: GDriveUrls,
  input: {
    pageToken?: string;
    pageSize?: number;
    q?: string;
    orderBy?: string;
  },
): Promise<{ files: GDriveFile[]; nextPageToken: string | undefined } | null> {
  const pageSize = input.pageSize ?? 100;
  const params = new URLSearchParams({
    fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink)",
    ...(input.pageToken && { pageToken: input.pageToken }),
    ...(pageSize && { pageSize: String(pageSize) }),
    ...(input.q && { q: input.q }),
    ...(input.orderBy && { orderBy: input.orderBy }),
  });
  const res = await fetchFn(`${urls.api}/files?${params}`, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    nextPageToken?: string;
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      modifiedTime?: string;
      webViewLink?: string;
      iconLink?: string;
    }>;
  };
  return {
    files: (body.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: f.size,
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink,
      iconLink: f.iconLink,
      kind: isFolder(f.mimeType) ? "folder" : "file",
    })),
    nextPageToken: body.nextPageToken ?? undefined,
  };
}

/** File metadata. */
export async function getFile(
  accessToken: string,
  fileId: string,
  fetchFn: typeof fetch,
  urls: GDriveUrls,
): Promise<GDriveFile | null> {
  const res = await fetchFn(
    `${urls.api}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink,iconLink,parents`,
    {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    },
  );
  if (!res.ok) return null;
  const f = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    modifiedTime?: string;
    webViewLink?: string;
    iconLink?: string;
    parents?: string[];
  };
  const result: GDriveFile = {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    size: f.size,
    modifiedTime: f.modifiedTime,
    webViewLink: f.webViewLink,
    iconLink: f.iconLink,
    kind: isFolder(f.mimeType) ? "folder" : "file",
  };
  if (f.parents) result.parents = f.parents;
  return result;
}

/** Download a file's text content (alt=media). */
export async function downloadFile(
  accessToken: string,
  fileId: string,
  fetchFn: typeof fetch,
  urls: GDriveUrls,
): Promise<string | null> {
  const res = await fetchFn(`${urls.api}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  return res.text();
}

/** Create a file in a folder. `body` is the file's UTF-8 text.
 *
 * Google Drive v3 requires metadata (name, parents) to be sent separately from the media body.
 * We first create the file metadata, then upload the content via uploadType=media PATCH.
 */
export async function createFile(
  accessToken: string,
  fetchFn: typeof fetch,
  urls: GDriveUrls,
  input: { folderId?: string; name: string; body: string },
): Promise<{ id: string; webViewLink: string } | null> {
  // Step 1: create the file metadata (name + parent folder).
  const meta = await fetchFn(`${urls.api}/files`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: input.name,
      ...(input.folderId ? { parents: [input.folderId] } : {}),
    }),
  });
  if (!meta.ok) return null;
  const createdMeta = (await meta.json()) as { id?: unknown; webViewLink?: unknown };
  if (typeof createdMeta.id !== "string") return null;

  // Step 2: upload the content via uploadType=media on the upload subdomain.
  const res = await fetchFn(
    `${urls.api.replace("/drive/v3", "/upload/drive/v3")}/files/${encodeURIComponent(createdMeta.id)}?uploadType=media`,
    {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        "content-type": "text/markdown",
      },
      body: input.body,
    },
  );
  if (!res.ok) return null;
  const updated = (await res.json()) as { id?: unknown; webViewLink?: unknown };
  if (typeof updated.id !== "string") return null;
  return {
    id: updated.id,
    webViewLink: typeof updated.webViewLink === "string" ? updated.webViewLink : "",
  };
}

/** Overwrite a file's content. Optionally moves the file to a new folder via addParents/removeParents. */
export async function updateFile(
  accessToken: string,
  fileId: string,
  fetchFn: typeof fetch,
  urls: GDriveUrls,
  body: string,
  addParents?: string,
  removeParents?: string,
  name?: string,
): Promise<{ id: string } | null> {
  // Update Drive metadata separately from the media body. This is needed to rename
  // an existing file and to move it when the selected folder changes.
  const metadata: { name?: string } = {};
  if (name !== undefined) metadata.name = name;
  const metadataParams = new URLSearchParams();
  if (addParents) metadataParams.set("addParents", addParents);
  if (removeParents) metadataParams.set("removeParents", removeParents);
  const metadataQuery = metadataParams.toString();
  if (Object.keys(metadata).length > 0 || metadataQuery) {
    const metadataResponse = await fetchFn(
      `${urls.api}/files/${encodeURIComponent(fileId)}${metadataQuery ? `?${metadataQuery}` : ""}`,
      {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify(metadata),
      },
    );
    if (!metadataResponse.ok) return null;
  }

  const params = new URLSearchParams({ uploadType: "media" });

  const res = await fetchFn(
    `${urls.api.replace("/drive/v3", "/upload/drive/v3")}/files/${encodeURIComponent(fileId)}?${params}`,
    {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        "content-type": "text/markdown",
      },
      body,
    },
  );
  if (!res.ok) {
    return null;
  }
  const updated = (await res.json()) as { id?: unknown };
  if (typeof updated.id !== "string") return null;
  return { id: updated.id };
}
