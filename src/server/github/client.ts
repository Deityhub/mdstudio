// The few GitHub calls the connection needs. The addresses can be changed (GITHUB_URL and
// GITHUB_API_URL) so tests and GitHub Enterprise can point somewhere else.
import { getEnv } from "../env";

export type GithubUrls = { web: string; api: string };
export type GithubApp = { clientId: string; clientSecret: string };

export const githubUrls = (request: Request): GithubUrls => ({
  web: getEnv(request, "GITHUB_URL")?.replace(/\/$/, "") ?? "https://github.com",
  api: getEnv(request, "GITHUB_API_URL")?.replace(/\/$/, "") ?? "https://api.github.com",
});

export const apiHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: "application/vnd.github+json",
  "user-agent": "mdstudio",
});

/** What GitHub handed back for a code, or for a refresh token. */
export type GithubGrant = {
  token: string;
  scope: string;
  /** Seconds until the access token stops working; absent when GitHub said it never expires. */
  expiresIn?: number;
  /** The refresh token that renews the access one; absent when the access token never expires. */
  refreshToken?: string;
  /** Seconds until the refresh token stops working if it goes unused. */
  refreshExpiresIn?: number;
};

/** Trades the one-time code for an access token (plus a refresh token and the expiries, when
 * GitHub issues an expiring one) and the scopes that were granted. */
export async function exchangeCode(
  urls: GithubUrls,
  app: GithubApp,
  input: { code: string; verifier: string; redirectUri: string },
  fetchFn: typeof fetch,
): Promise<GithubGrant | null> {
  const res = await fetchFn(`${urls.web}/login/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    access_token?: unknown;
    scope?: unknown;
    expires_in?: unknown;
    refresh_token?: unknown;
    refresh_token_expires_in?: unknown;
  };
  if (typeof body.access_token !== "string") return null;
  const expiresIn = seconds(body.expires_in);
  const refreshExpiresIn = seconds(body.refresh_token_expires_in);
  return {
    token: body.access_token,
    scope: scopeOf(body.scope),
    ...(expiresIn !== null && { expiresIn }),
    ...(typeof body.refresh_token === "string" && { refreshToken: body.refresh_token }),
    ...(refreshExpiresIn !== null && { refreshExpiresIn }),
  };
}

const scopeOf = (scope: unknown) =>
  (typeof scope === "string" ? scope : "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .join(" ");

const seconds = (value: unknown): number | null =>
  typeof value === "number"
    ? value
    : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
      ? Number(value)
      : null;

/** Trades a refresh token for a new access token. GitHub rotates both: the refresh token in the
 * answer replaces the one that was sent, and the old pair stops working. `rejected` says GitHub
 * refused the refresh token itself (expired or revoked, so the writer must connect again); a
 * network or server failure answers `rejected: false` and the connection is left alone. */
export async function refreshAccessToken(
  urls: GithubUrls,
  app: GithubApp,
  refreshToken: string,
  fetchFn: typeof fetch,
): Promise<{ ok: true; grant: GithubGrant } | { ok: false; rejected: boolean }> {
  const res = await fetchFn(`${urls.web}/login/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  }).catch(() => null);
  const rejected = res === null || res.status === 400 || res.status === 401 || res.status === 403;
  if (!res?.ok) return { ok: false, rejected };
  const body = (await res.json().catch(() => null)) as {
    access_token?: unknown;
    expires_in?: unknown;
    refresh_token?: unknown;
    refresh_token_expires_in?: unknown;
  } | null;
  if (typeof body?.access_token !== "string") return { ok: false, rejected: true };
  const expiresIn = seconds(body.expires_in);
  const refreshExpiresIn = seconds(body.refresh_token_expires_in);
  return {
    ok: true,
    grant: {
      token: body.access_token,
      // A GitHub App answers with an empty scope; the connection keeps the one it was granted.
      scope: "",
      ...(expiresIn !== null && { expiresIn }),
      ...(typeof body.refresh_token === "string" && { refreshToken: body.refresh_token }),
      ...(refreshExpiresIn !== null && { refreshExpiresIn }),
    },
  };
}

export async function githubViewer(urls: GithubUrls, token: string, fetchFn: typeof fetch) {
  const res = await fetchFn(`${urls.api}/user`, { headers: apiHeaders(token) });
  if (!res.ok) return null;
  const body = (await res.json()) as { id?: unknown; login?: unknown };
  return typeof body.id === "number" && typeof body.login === "string"
    ? { id: String(body.id), login: body.login }
    : null;
}

/** Asks GitHub to stop honouring a token. Best effort: the caller forgets it either way. */
export async function revokeToken(
  urls: GithubUrls,
  app: GithubApp,
  token: string,
  fetchFn: typeof fetch,
) {
  try {
    const res = await fetchFn(`${urls.api}/applications/${app.clientId}/token`, {
      method: "DELETE",
      headers: {
        ...apiHeaders(token),
        authorization: `Basic ${btoa(`${app.clientId}:${app.clientSecret}`)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ access_token: token }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
