import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, AccountUser } from "@/lib/account/client";
import { accountStore } from "@/lib/account/store";
import type { ShareComment } from "@/lib/share/protocol";
import { ShareComments } from "./Comments";

// a live connection (the same one on every render), so the first read happens with the mount
const link = vi.hoisted(() => ({ live: {} }));
vi.mock("@/lib/realtime/hooks", () => ({ useRealtime: () => link.live }));
const load = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/share/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/share/api")>("@/lib/share/api");
  return { ...actual, commentsApi: { list: (...args: unknown[]) => load.list(...args) } };
});

const user = (over: Partial<AccountUser> = {}): AccountUser => ({
  id: "u1",
  email: "reader@example.com",
  displayName: "Reader",
  emailVerified: true,
  ...over,
});

const signedOut: Account = {
  user: null,
  github: false,
  google: false,
  githubPublish: false,
  images: false,
  googleDrive: false,
  email: true,
  turnstile: null,
};

const signedIn = (over: Partial<AccountUser> = {}): Account => ({
  ...signedOut,
  user: user(over),
});

const comment = (over: Partial<ShareComment> = {}): ShareComment => ({
  id: "c1",
  parentId: null,
  author: "Reader",
  mine: false,
  line: 3,
  snippet: "Ship on Friday.",
  body: "Which Friday?",
  outdated: false,
  resolved: false,
  createdAt: 1_700_000_000_000,
  ...over,
});

/** The rendered text of a shared page, with the lines the comments are tied to. */
function mount(account: Account | null) {
  if (account) accountStore.set(account);
  const body = document.createElement("div");
  body.innerHTML = `<p data-sl="3">Ship on Friday.</p>`;
  const shown: boolean[] = [];
  const view = render(
    <ShareComments
      slug="slug"
      html="<p>Ship on Friday.</p>"
      body={{ current: body }}
      enabled
      onSignedIn={() => {}}
      onSideChange={(side) => {
        shown.push(side);
      }}
    />,
  );
  return { view, shown };
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = ((query: string) => ({
    matches: query.includes("min-width"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  })) as unknown as typeof window.matchMedia;
  load.list.mockReset();
  load.list.mockResolvedValue([]);
});

afterEach(() => {
  accountStore.set(signedOut);
});

describe("the comments column beside a shared page", () => {
  it("keeps room for the notice while this reader cannot comment yet", async () => {
    const { shown } = mount(null);
    await act(async () => {});
    expect(screen.getByText("The writer is taking comments.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in to read and write comments" })).toBeTruthy();
    expect(shown.at(-1)).toBe(true);
  });

  it("asks a signed-in reader with an unconfirmed address to confirm it", async () => {
    const { shown } = mount(signedIn({ emailVerified: false }));
    await act(async () => {});
    expect(screen.getByText("Confirm your email address to read and write them.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in to read and write comments" })).toBeNull();
    expect(shown.at(-1)).toBe(true);
  });

  it("keeps no room once this reader can comment and nothing is written yet", async () => {
    const { shown } = mount(signedIn());
    await act(async () => {});
    expect(screen.queryByText("The writer is taking comments.")).toBeNull();
    expect(shown.at(-1)).toBe(false);
  });

  it("makes room again as soon as there is a comment to show", async () => {
    load.list.mockResolvedValue([comment()]);
    const { shown } = mount(signedIn());
    await act(async () => {});
    expect(screen.getByText("Which Friday?")).toBeTruthy();
    expect(shown.at(-1)).toBe(true);
  });
});
