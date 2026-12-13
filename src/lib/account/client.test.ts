import { afterEach, describe, expect, it, vi } from "vitest";
import { authMessage, fetchAccount, signIn, signOut } from "./client";

const reply = (body: unknown, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(body, { status })),
  );
afterEach(() => vi.unstubAllGlobals());

describe("account client", () => {
  it("reads the signed-in user and the available providers", async () => {
    reply({
      user: { id: "1", email: "a@b.co", displayName: null, emailVerified: true },
      providers: { github: true, google: true, githubPublish: true },
    });
    expect(await fetchAccount()).toEqual({
      user: { id: "1", email: "a@b.co", displayName: null, emailVerified: true },
      github: true,
      google: true,
      githubPublish: true,
      images: false,
      googleDrive: false,
      email: false,
      turnstile: null,
      notice: null,
      signupsOpen: true,
    });
  });

  it("treats a failed request as signed out, unless an account was remembered", async () => {
    const offline = () =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Promise.reject(new TypeError("offline"))),
      );
    localStorage.clear();
    offline();
    expect(await fetchAccount()).toEqual({
      user: null,
      github: false,
      google: false,
      githubPublish: false,
      images: false,
      googleDrive: false,
      email: false,
      turnstile: null,
      notice: null,
      signupsOpen: true,
    });
    reply({
      user: { id: "1", email: "a@b.co", displayName: null, emailVerified: true },
      providers: {},
    });
    await fetchAccount();
    offline();
    expect((await fetchAccount()).user).toMatchObject({ id: "1" });
    // The server saying nobody is signed in clears it.
    reply({ user: null, providers: {} });
    await fetchAccount();
    offline();
    expect((await fetchAccount()).user).toBeNull();
  });

  it("signs in and maps server errors to messages", async () => {
    reply({ user: { id: "1", email: "a@b.co", displayName: null, emailVerified: true } });
    expect(await signIn("login", "a@b.co", "pw")).toMatchObject({ user: { email: "a@b.co" } });
    reply({ error: "invalid_credentials" }, 401);
    expect(await signIn("login", "a@b.co", "pw")).toEqual({
      error: authMessage("invalid_credentials"),
    });
    reply({ error: "email_taken" }, 409);
    expect(await signIn("signup", "a@b.co", "pw")).toEqual({ error: authMessage("email_taken") });
  });

  it("explains the OAuth errors the callback can send", () => {
    for (const code of [
      "github_failed",
      "no_verified_email",
      "email_in_use",
      "github_unavailable",
      "google_failed",
      "google_unavailable",
      "google_denied",
    ])
      expect(authMessage(code)).not.toBe(authMessage("anything else"));
  });

  it("tells someone whose email already has an account how to get back in", () => {
    expect(authMessage("email_taken")).toMatch(/Forgot password/);
  });

  it("signs out", async () => {
    reply({ ok: true });
    await expect(signOut()).resolves.toBeUndefined();
  });
});
