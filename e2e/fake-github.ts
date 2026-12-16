// A stand-in for github.com and api.github.com for the specs about connecting and publishing. The
// sign-in side (authorize, token, who am I, revoke) is here; the repository side is the in-memory
// fake the unit tests use (src/server/github/fake.ts). Run with bun: `bun e2e/fake-github.ts`.
import { createServer } from "node:http";
import { fakeGithub } from "../src/server/github/fake";

const PORT = Number(process.env["PORT"] ?? 4382);
// GitHub issues user access tokens that expire (8 hours) with a refresh token that expires after
// 6 months unused, and rotates both whenever the refresh token is traded. `expiring` makes the
// next code bring a token that has already run out, so a spec can publish through a refresh.
const state = { revoked: 0, refreshed: 0, expiring: false };
const api = fakeGithub("gho_fake");
/** The access tokens this GitHub still honours; the API itself only knows one writer. */
const live = new Set<string>();
/** refresh token -> the access token it was issued with. */
const issued = new Map<string, string>();
let minted = 0;
const mint = () => `${minted++}`;
api.addRepo("octo/blog", { files: { "README.md": "# blog" } });
api.addRepo("octo/readonly", { push: false });

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const method = req.method ?? "GET";
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  if (url.pathname === "/login/oauth/authorize") {
    // the code carries the scope that was asked for, so the token exchange can report it
    const code = `code.${Buffer.from(url.searchParams.get("scope") ?? "").toString("base64url")}`;
    const back = new URL(url.searchParams.get("redirect_uri")!);
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state")!);
    return send(302, undefined, { location: back.toString() });
  }
  if (url.pathname === "/login/oauth/access_token" && method === "POST") {
    const sent = JSON.parse(text || "{}");
    const spending = sent["grant_type"] === "refresh_token";
    // the code carries the scope that was asked for, so the exchange can report it
    const asked = Buffer.from(
      String(sent["code"] ?? "").split(".")[1] ?? "",
      "base64url",
    ).toString();
    if (spending) {
      const offered = String(sent["refresh_token"] ?? "");
      // trading one kills the pair it was issued with (GitHub rotates both tokens)
      if (!issued.has(offered)) return send(400, { error: "bad_refresh_token" });
      live.delete(issued.get(offered) ?? "");
      issued.delete(offered);
      state.refreshed += 1;
    }
    const n = mint();
    // with `expiring` on, the access token a code brings has already run out (once)
    const soon = !spending && state.expiring;
    if (soon) state.expiring = false;
    const access = soon ? `gho_soon_${n}` : `ghu_${n}`;
    const refresh = `ghr_${n}`;
    issued.set(refresh, access);
    live.add(access);
    return send(200, {
      access_token: access,
      expires_in: soon ? 0 : 28_800,
      refresh_token: refresh,
      refresh_token_expires_in: 15_897_600,
      scope: spending ? "" : asked.split(" ").join(","),
    });
  }
  if (url.pathname === "/user")
    return live.has((req.headers.authorization ?? "").replace("Bearer ", ""))
      ? send(200, { id: 7, login: "octo" })
      : send(401, { message: "Bad credentials" });
  if (url.pathname.startsWith("/applications/") && method === "DELETE") {
    state.revoked += 1;
    return send(204);
  }
  if (url.pathname === "/__expiring") {
    state.expiring = url.searchParams.get("on") === "1";
    return send(200, { expiring: state.expiring });
  }
  if (url.pathname === "/__state") return send(200, state);
  // what the specs look at: a file as a branch has it, and the pull requests of a repository
  if (url.pathname === "/__file") {
    const p = url.searchParams;
    const file = api.fileAt(p.get("repo")!, p.get("branch")!, p.get("path")!);
    return file ? send(200, file) : send(404, { message: "no such file" });
  }
  if (url.pathname === "/__pulls")
    return send(200, api.repos.get(url.searchParams.get("repo")!)?.pulls ?? []);
  if (url.pathname === "/__gists") return send(200, Object.fromEntries(api.gists));

  // the API sees one writer: any token this GitHub issued stands for them
  const bearer = (req.headers.authorization ?? "").replace("Bearer ", "");
  if (bearer && !live.has(bearer)) return send(401, { message: "Bad credentials" });
  const reply = await api.fetch(`http://localhost:${PORT}${url.pathname}${url.search}`, {
    method,
    headers: { authorization: "Bearer gho_fake" },
    ...(text ? { body: text } : {}),
  });
  const headers: Record<string, string> = { "content-type": "application/json" };
  const link = reply.headers.get("link");
  if (link) headers["link"] = link; // GitHub's pagination header, passed on
  res.writeHead(reply.status, headers);
  res.end(await reply.text());
}).listen(PORT);
