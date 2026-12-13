import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/lib/checker/config";
import type { AiEdit } from "./AiEditDialog";
import { AiEditDialog } from "./AiEditDialog";

const connection = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-test",
  apiKey: "key",
};
const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));

vi.mock("@/lib/ai/provider", () => ({ generateWithProvider: generate }));
vi.mock("@/lib/ai/integrations", () => ({
  ai: { connection: () => connection },
  useAi: () => ({ items: [], selected: undefined, keys: {}, cloud: "ready" }),
}));
vi.mock("@/lib/ai/cloud", () => ({ useAiCloud: () => undefined }));

/** A fix: an instruction the Checks panel asked for, not an open-ended writing request. */
const fix: AiEdit & { from: number; to: number } = {
  text: "Raw <b>html</b>",
  from: 0,
  to: 13,
  label: "Fix with AI",
  instruction: "Fix this problem so the text works on Strict CommonMark: Raw HTML is stripped.",
};

const dialog = () =>
  render(
    <AiEditDialog
      edit={fix}
      profile="commonmark"
      checkConfig={DEFAULT_CONFIG}
      onClose={() => {}}
      onAccept={vi.fn()}
    />,
  );
const run = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Run" })));

/** The answers for one request, in order: the dialog asks again when the first brings problems. */
const answers: string[] = [];
beforeEach(() => {
  answers.length = 0;
  generate.mockReset();
  generate.mockImplementation(
    async (_c: unknown, _r: unknown, _s: unknown, onEvent: (e: unknown) => void) => {
      onEvent({ type: "text", text: answers.shift() ?? "" });
    },
  );
});

describe("accepting a fix the AI answered", () => {
  it("takes a rewrite that brings no new problem on the first press", async () => {
    answers.push("Raw html");
    const onAccept = vi.fn();
    render(
      <AiEditDialog
        edit={fix}
        profile="commonmark"
        checkConfig={DEFAULT_CONFIG}
        onClose={() => {}}
        onAccept={onAccept}
      />,
    );
    await run();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledWith("Raw html");
  });

  it("asks again with the problems named, and the second answer wins", async () => {
    answers.push("Fixed, but [[a wiki link]]", "Fixed html, plainly");
    const onAccept = vi.fn();
    render(
      <AiEditDialog
        edit={fix}
        profile="commonmark"
        checkConfig={DEFAULT_CONFIG}
        onClose={() => {}}
        onAccept={onAccept}
      />,
    );
    await run();

    expect(generate).toHaveBeenCalledTimes(2);
    const retry = generate.mock.calls[1]![1] as { instruction: string };
    expect(retry.instruction).toMatch(/only work in Obsidian-style tools/);
    expect(retry.instruction).toMatch(/without introducing them/i);
    // the second answer is clean, so one press applies it and nothing is warned about
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledWith("Fixed html, plainly");
  });

  it("asks again only once when the second answer is just as bad", async () => {
    answers.push("Fixed, but [[a wiki link]]", "Fixed again, but [[a wiki link]]");
    const onAccept = vi.fn();
    render(
      <AiEditDialog
        edit={fix}
        profile="commonmark"
        checkConfig={DEFAULT_CONFIG}
        onClose={() => {}}
        onAccept={onAccept}
      />,
    );
    await run();

    expect(generate).toHaveBeenCalledTimes(2);
    // still bad: one press arms, one more applies it
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add them" }));
    expect(onAccept).toHaveBeenCalledWith("Fixed again, but [[a wiki link]]");
  });

  it("does not warn about a plain writing request on a selection", async () => {
    answers.push("[[a wiki link]]");
    render(
      <AiEditDialog
        edit={{ text: "Something short.", action: "improve", label: "Improve writing" }}
        profile="commonmark"
        checkConfig={DEFAULT_CONFIG}
        onClose={() => {}}
        onAccept={vi.fn()}
      />,
    );
    await run();
    expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("opens without a request", () => {
    dialog();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
