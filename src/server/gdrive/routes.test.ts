// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeDb } from "../../../infra/db/node";
import { googleDriveConnections, googleDriveDestinations } from "../../../infra/db/schema";
import { importTokenKey, sealToken } from "../github/crypto";
import { pushDocs } from "../sync/service";
import { signup } from "../auth/service";
import type { Db } from "../db";

vi.mock("../db", () => ({ getDb: async () => db }));

const routes = await import("./routes");
const t0 = Date.UTC(2026, 11, 3, 10, 0);
const raw = btoa(String.fromCharCode(...new Uint8Array(32).fill(4)));
const USER_A_EMAIL = "a@x.co";
const USER_B_EMAIL = "b@x.co";
let db: Db;
let key: CryptoKey;

// A fake `fetch` that intercepts Google Drive v3 calls.
type DriveFetch = {
  calls: Array<{ method: string; url: string; body?: string | undefined }>;
  files: Map<string, { id: string; name: string; mimeType: string; parents?: string[] }>;
  failNext: boolean;
};
const makeFetch = (): DriveFetch => ({
  calls: [],
  files: new Map(),
  failNext: false,
});

const driveFetch =
  (df: DriveFetch) =>
  async (input: string | URL | Request, init?: RequestInit | undefined): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    const body = (init?.body as string | undefined) ?? undefined;
    df.calls.push({ method, url, body });

    if (df.failNext) {
      df.failNext = false;
      return new Response(null, { status: 500 });
    }

    const u = new URL(url);

    // --- list files ---
    if (u.pathname.endsWith("/files") && method === "GET" && !u.searchParams.has("alt")) {
      const q = u.searchParams.get("q") ?? "";
      const folderMatch = q.match(/'([^']+)' in parents/);
      let folderId = folderMatch ? folderMatch[1] : undefined;
      // the client sends folderId as its own query param; the server reads q, so support both
      if (!folderId) folderId = u.searchParams.get("folderId") ?? undefined;
      const nameMatch = q.match(/name = '([^']+)'/);
      const nameFilter = nameMatch ? nameMatch[1] : undefined;
      const pageToken = u.searchParams.get("pageToken");

      let results = [...df.files.values()].filter((f) => {
        if (folderId !== undefined && f.parents?.includes(folderId) === false) return false;
        if (nameFilter !== undefined && f.name !== nameFilter) return false;
        return true;
      });

      const pageSize = Number(u.searchParams.get("pageSize")) || 100;
      let nextPageToken: string | undefined;
      if (!pageToken && results.length > pageSize) {
        nextPageToken = "page2";
        results = results.slice(0, pageSize);
      } else if (pageToken === "page2") {
        results = [...df.files.values()]
          .filter((f) => {
            if (folderId !== undefined && f.parents?.includes(folderId) === false) return false;
            if (nameFilter !== undefined && f.name !== nameFilter) return false;
            return true;
          })
          .slice(pageSize);
      }

      return Response.json({
        files: results.map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: undefined,
          modifiedTime: undefined,
          webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
          iconLink: undefined,
        })),
        nextPageToken,
      });
    }

    // --- get file metadata ---
    const getMatch = u.pathname.match(/\/files\/([^/]+)$/);
    if (getMatch && method === "GET" && !u.searchParams.has("alt")) {
      const fileId = getMatch[1];
      if (!fileId) return new Response(null, { status: 404 });
      const f = df.files.get(fileId);
      if (!f) return new Response(null, { status: 404 });
      return Response.json({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        size: undefined,
        modifiedTime: undefined,
        webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
        iconLink: undefined,
        parents: f.parents,
      });
    }

    // --- create file ---
    if (u.pathname.endsWith("/files") && method === "POST") {
      const meta = JSON.parse(init?.body as string);
      const id = `file_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      df.files.set(id, {
        id,
        name: String(meta.name),
        mimeType: "text/markdown",
        ...(meta.parents ? { parents: [String(meta.parents[0])] } : {}),
      });
      return Response.json({ id, webViewLink: `https://drive.google.com/file/d/${id}/view` });
    }

    // --- update / overwrite file ---
    const updateMatch = u.pathname.match(/\/files\/([^/]+)/);
    if (updateMatch && method === "PATCH") {
      const fileId = updateMatch[1];
      if (!fileId) return new Response(null, { status: 404 });
      const f = df.files.get(fileId);
      if (!f) return new Response(null, { status: 404 });
      return Response.json({ id: f.id });
    }

    return new Response(null, { status: 404 });
  };

const as = (token: string | null, method: string, url: string, body?: unknown) =>
  new Request(`http://x.test${url}`, {
    method,
    headers: {
      origin: "http://x.test",
      "content-type": "application/json",
      ...(token ? { cookie: `mdstudio_session=${token}` } : {}),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });

const connect = async (userId: string) =>
  db.insert(googleDriveConnections).values({
    userId,
    driveUserId: `drive_${userId}`,
    email: `${userId}@x.co`,
    scope: "https://www.googleapis.com/auth/drive",
    tokenSealed: await sealToken(
      key,
      JSON.stringify({ accessToken: "fake_access_token", refreshToken: "fake_refresh_token" }),
      userId,
    ),
    createdAt: t0,
    updatedAt: t0,
  });

const addDoc = async (userId: string, docId: string, title = "Report") =>
  await pushDocs(
    db,
    userId,
    [
      {
        id: `${userId}:${docId}`,
        baseVersion: 0,
        title,
        content: "text",
        createdAt: 1,
        editedAt: t0,
      },
    ],
    t0,
  );

const addDestination = async (
  userId: string,
  documentId: string,
  driveFileId: string,
  folderId = "folder_1",
  folderName = "My Drive",
  fileName = "Report.md",
) =>
  await db.insert(googleDriveDestinations).values({
    userId,
    documentId,
    driveFileId,
    folderId,
    folderName,
    fileName,
    webViewLink: `https://drive.google.com/file/d/${driveFileId}/view`,
    savedAt: t0,
  });

let userAId: string;
let userBId: string;
let tokenA: string;

beforeEach(async () => {
  db = createNodeDb(":memory:") as unknown as Db;
  key = (await importTokenKey(raw))!;
  process.env["GDRIVE_CLIENT_ID"] = "client_id";
  process.env["GDRIVE_CLIENT_SECRET"] = "client_secret";
  process.env["GDRIVE_TOKEN_KEY"] = raw;

  const a = await signup(db, { email: USER_A_EMAIL, password: "a long enough password" }, t0);
  if ("error" in a) throw new Error(a.error);
  userAId = a.user.id;
  tokenA = a.token;

  const b = await signup(db, { email: USER_B_EMAIL, password: "a long enough password" }, t0);
  if ("error" in b) throw new Error(b.error);
  userBId = b.user.id;

  await connect(userAId);
  await connect(userBId);
});

describe("files handler - pagination in a nested folder", () => {
  it("sends folderId and pageToken on the next page request", async () => {
    const df = makeFetch();
    df.files.set("f1", {
      id: "f1",
      name: "a.md",
      mimeType: "text/markdown",
      parents: ["folder_1"],
    });
    df.files.set("f2", {
      id: "f2",
      name: "b.md",
      mimeType: "text/markdown",
      parents: ["folder_1"],
    });
    df.files.set("f3", {
      id: "f3",
      name: "c.md",
      mimeType: "text/markdown",
      parents: ["folder_1"],
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(driveFetch(df));

    const res = await routes.filesHandler(
      as(tokenA, "GET", "/api/gdrive/files?q='folder_1' in parents&pageSize=2"),
    );
    const body = (await res.json()) as { files: Array<{ id: string }>; nextPageToken?: string };
    expect(res.status).toBe(200);
    expect(body.nextPageToken).toBe("page2");

    const res2 = await routes.filesHandler(
      as(tokenA, "GET", "/api/gdrive/files?q='folder_1' in parents&pageToken=page2&pageSize=2"),
    );
    const body2 = (await res2.json()) as { files: Array<{ id: string }> };
    expect(res2.status).toBe(200);
    expect(body2.files).toHaveLength(1);
    expect(body2.files[0]!.id).toBe("f3");

    const listCalls = df.calls.filter(
      (c) => c.method === "GET" && c.url.includes("/files") && !c.url.includes("alt=media"),
    );
    expect(listCalls[0]!.url).toContain("folder_1");
    expect(listCalls[0]!.url).toContain("pageSize=2");
    expect(listCalls[1]!.url).toContain("folder_1");
    expect(listCalls[1]!.url).toContain("pageToken=page2");

    fetchSpy.mockRestore();
  });
});

describe("upload handler - name collision is folder-scoped", () => {
  it("does not collide when a same-named file lives in another folder", async () => {
    const df = makeFetch();
    df.files.set("f_other", {
      id: "f_other",
      name: "Report.md",
      mimeType: "text/markdown",
      parents: ["folder_2"],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(driveFetch(df));

    await addDoc(userAId, "d1");

    const res = await routes.uploadHandler(
      as(tokenA, "POST", "/api/gdrive/upload", {
        documentId: `${userAId}:d1`,
        content: "# New",
        folderId: "folder_1",
        fileName: "Report.md",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.fileName).toBe("Report.md");
    fetchSpy.mockRestore();
  });

  it("collides when a same-named file lives in the selected folder", async () => {
    const df = makeFetch();
    df.files.set("f_existing", {
      id: "f_existing",
      name: "Report.md",
      mimeType: "text/markdown",
      parents: ["folder_1"],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(driveFetch(df));

    await addDoc(userAId, "d2");

    const res = await routes.uploadHandler(
      as(tokenA, "POST", "/api/gdrive/upload", {
        documentId: `${userAId}:d2`,
        content: "# New",
        folderId: "folder_1",
        fileName: "Report.md",
      }),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("drive_name_collision");
    expect(body.existingFile.id).toBe("f_existing");
    fetchSpy.mockRestore();
  });
});

describe("overwrite handler - per-user destination isolation", () => {
  it("only changes the requesting user's destination row for the same Drive file ID", async () => {
    const df = makeFetch();
    df.files.set("f_shared", {
      id: "f_shared",
      name: "Report.md",
      mimeType: "text/markdown",
      parents: ["folder_1"],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(driveFetch(df));

    await addDoc(userAId, "doc_shared");
    await addDoc(userBId, "doc_shared");
    await addDestination(
      userAId,
      `${userAId}:doc_shared`,
      "f_shared",
      "folder_1",
      "My Drive",
      "Report.md",
    );
    await addDestination(userBId, `${userBId}:doc_shared`, "f_shared", "folder_1", "Report.md");

    const res = await routes.uploadHandler(
      as(tokenA, "POST", "/api/gdrive/upload", {
        documentId: `${userAId}:doc_shared`,
        content: "# updated by a",
        folderId: "folder_1",
        fileName: "Report.md",
        overwriteFileId: "f_shared",
      }),
    );
    expect(res.status).toBe(200);

    const all = await db.select().from(googleDriveDestinations);
    expect(all).toHaveLength(2);
    const bRow = all.find((r) => r.userId === userBId);
    expect(bRow).toBeDefined();
    expect(bRow!.driveFileId).toBe("f_shared");

    const aRow = all.find((r) => r.userId === userAId);
    expect(aRow!.fileName).toBe("Report.md");

    fetchSpy.mockRestore();
  });
});

describe("existing-destination save - changed filename is used", () => {
  it("updates Drive metadata and the DB destination with the new filename", async () => {
    const df = makeFetch();
    df.files.set("f_shared", {
      id: "f_shared",
      name: "eg.md",
      mimeType: "text/markdown",
      parents: ["folder_1"],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(driveFetch(df));

    await addDoc(userAId, "d1");
    await addDestination(userAId, `${userAId}:d1`, "f_shared", "folder_1", "My Drive", "eg.md");

    const res = await routes.uploadHandler(
      as(tokenA, "POST", "/api/gdrive/upload", {
        documentId: `${userAId}:d1`,
        content: "# updated",
        folderId: "folder_1",
        fileName: "egg.md",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.fileName).toBe("egg.md");

    const [dest] = await db
      .select({
        fileName: googleDriveDestinations.fileName,
        driveFileId: googleDriveDestinations.driveFileId,
      })
      .from(googleDriveDestinations);
    expect(dest).toBeDefined();
    expect(dest!.fileName).toBe("egg.md");
    expect(dest!.driveFileId).toBe("f_shared");

    const updateCalls = df.calls.filter(
      (c) => c.method === "PATCH" && c.url.includes("/files/f_shared"),
    );
    // metadata call: PATCH to /files/f_shared without uploadType=media, name in body
    const metadataCall = updateCalls.find(
      (c) => !c.url.includes("uploadType=media") && c.body && c.body.includes("egg.md"),
    );
    expect(metadataCall).toBeDefined();
    expect(metadataCall!.body).toContain("egg.md");

    fetchSpy.mockRestore();
  });
});
