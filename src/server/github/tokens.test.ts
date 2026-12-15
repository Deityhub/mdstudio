// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { createNodeDb } from "../../../infra/db/node";
import { githubConnections, users } from "../../../infra/db/schema";
import type { Db } from "../db";
import { importTokenKey, openToken, sealToken } from "./crypto";
import { EXPIRY_BUFFER_MS, validGithubToken } from "./tokens";

const cfg = { clientId: "cid", clientSecret: "secret" };
const urls = { web: "https://github.test", api: "https://api.github.test" };
const t0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const ACCESS_SECONDS = 28_800;
const REFRESH_SECONDS = 15_897_600;
let db: Db;
let key: CryptoKey;

const raw = (n: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(n)));
beforeEach(async () => {
  db = createNodeDb(":memory:") as unknown as Db;
  key = (await importTokenKey(raw(3)))!;
  for (const id of ["a", "b"])
    await db.insert(users).values({ id, email: `${id}@x.co`, createdAt: t0, updatedAt: t0 });
});

/** A connection whose access token expires at `t0 + accessSeconds` seconds. */
async function connect(opts: { refresh?: string | null; refreshSeconds?: number | null } = {}) {
  const { refresh = "ghr_1", refreshSeconds = REFRESH_SECONDS } = opts;
  await db.insert(githubConnections).values({
    userId: "a",
    githubUserId: "42",
    login: "ada",
    scope: "public_repo gist",
    tokenSealed: await sealToken(key, "gho_1", "a"),
    refreshTokenSealed: refresh === null ? null : await sealToken(key, refresh, "a"),
    tokenExpiresAt: t0 + ACCESS_SECONDS * 1000,
    refreshTokenExpiresAt: refreshSeconds === null ? null : t0 + refreshSeconds * 1000,
    createdAt: t0,
    updatedAt: t0,
  });
}

type Refresh = { token?: string; status?: number; expiresIn?: number; refresh?: string };
/** GitHub's answer to a refresh: a rotated pair by default. */
const refreshMock =
  ({
    token = "ghu_2",
    status = 200,
    expiresIn = ACCESS_SECONDS,
    refresh = "ghr_2",
  }: Refresh = {}): typeof fetch =>
  (input, init) => {
    expect(String(input)).toBe("https://github.test/login/oauth/access_token");
    expect(JSON.parse(String(init?.body))).toEqual({
      client_id: "cid",
      client_secret: "secret",
      grant_type: "refresh_token",
      refresh_token: "ghr_1",
    });
    return Promise.resolve(
      token === undefined
        ? new Response("no", { status })
        : Response.json(
            {
              access_token: token,
              expires_in: expiresIn,
              refresh_token: refresh,
              refresh_token_expires_in: REFRESH_SECONDS,
              scope: "",
            },
            { status },
          ),
    );
  };

describe("validGithubToken", () => {
  it("opens the token as it is while it is still good", async () => {
    await connect();
    expect(
      await validGithubToken(
        db,
        key,
        cfg,
        urls,
        "a",
        refreshMock(),
        t0 + ACCESS_SECONDS * 1000 - EXPIRY_BUFFER_MS - 1,
      ),
    ).toEqual({ ok: true, token: "gho_1" });
  });

  it("renews it within 5 minutes of its expiry, and keeps the rotated pair", async () => {
    await connect();
    const now = t0 + ACCESS_SECONDS * 1000; // exactly when it runs out
    expect(await validGithubToken(db, key, cfg, urls, "a", refreshMock(), now)).toEqual({
      ok: true,
      token: "ghu_2",
    });
    const [row] = await db.select().from(githubConnections);
    expect(row?.tokenExpiresAt).toBe(now + ACCESS_SECONDS * 1000);
    expect(row?.refreshTokenExpiresAt).toBe(now + REFRESH_SECONDS * 1000);
    expect(row?.updatedAt).toBe(now);
    expect(await openToken(key, row!.refreshTokenSealed!, "a")).toBe("ghr_2");
    // the new pair is still good afterwards
    expect(await validGithubToken(db, key, cfg, urls, "a", refreshMock(), now + HOUR)).toEqual({
      ok: true,
      token: "ghu_2",
    });
  });

  it("uses a token GitHub said never expires, whatever the clock says", async () => {
    await db.insert(githubConnections).values({
      userId: "a",
      githubUserId: "42",
      login: "ada",
      scope: "public_repo gist",
      tokenSealed: await sealToken(key, "gho_forever", "a"),
      refreshTokenSealed: null,
      tokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      createdAt: t0,
      updatedAt: t0,
    });
    const renew = refreshMock();
    expect(
      await validGithubToken(db, key, cfg, urls, "a", renew, t0 + 10 * 365 * 24 * HOUR),
    ).toEqual({ ok: true, token: "gho_forever" });
  });

  it("keeps an expiring token it cannot renew until GitHub says the refresh token is no good", async () => {
    await connect();
    // GitHub could not be reached: the connection stays, and the next try renews it
    const down: typeof fetch = () => Promise.resolve(new Response("boom", { status: 502 }));
    expect(
      await validGithubToken(db, key, cfg, urls, "a", down, t0 + ACCESS_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "github_failed" });
    expect(await db.select().from(githubConnections)).toHaveLength(1);
    expect(
      await validGithubToken(db, key, cfg, urls, "a", refreshMock(), t0 + ACCESS_SECONDS * 1000),
    ).toEqual({ ok: true, token: "ghu_2" });
  });

  it("forgets the connection when GitHub refuses the refresh token, so the writer connects again", async () => {
    await connect();
    const refused: typeof fetch = () =>
      Promise.resolve(Response.json({ error: "bad_refresh_token" }, { status: 400 }));
    expect(
      await validGithubToken(db, key, cfg, urls, "a", refused, t0 + ACCESS_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "not_connected" });
    expect(await db.select().from(githubConnections)).toHaveLength(0);
    const dead: typeof fetch = () =>
      Promise.resolve(Response.json({ error: "incorrect_client_credentials" }, { status: 401 }));
    await connect();
    expect(
      await validGithubToken(db, key, cfg, urls, "a", dead, t0 + ACCESS_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "not_connected" });
    expect(await db.select().from(githubConnections)).toHaveLength(0);
  });

  it("forgets the connection when the refresh token itself is about to run out", async () => {
    await connect({ refreshSeconds: 60 });
    expect(
      await validGithubToken(db, key, cfg, urls, "a", refreshMock(), t0 + ACCESS_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "not_connected" });
    expect(await db.select().from(githubConnections)).toHaveLength(0);
  });

  it("forgets a connection whose expiring token has no refresh token to renew it with", async () => {
    await connect({ refresh: null });
    expect(
      await validGithubToken(db, key, cfg, urls, "a", refreshMock(), t0 + ACCESS_SECONDS * 1000),
    ).toEqual({ ok: false, reason: "not_connected" });
    expect(await db.select().from(githubConnections)).toHaveLength(0);
  });

  it("is null for another account, and for one whose key changed", async () => {
    await connect();
    expect(await validGithubToken(db, key, cfg, urls, "b", refreshMock(), t0)).toEqual({
      ok: false,
      reason: "not_connected",
    });
    const other = (await importTokenKey(raw(9)))!;
    expect(await validGithubToken(db, other, cfg, urls, "a", refreshMock(), t0)).toEqual({
      ok: false,
      reason: "not_connected",
    });
    expect(await db.select().from(githubConnections)).toHaveLength(1);
  });
});
