import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Issue } from "@/lib/markdown/markdown";
import { DEFAULT_CONFIG } from "@/lib/checker/config";
import { groupFixes } from "@/lib/ai/fix";

import { AiBulkFixDialog, type BulkFix } from "./AiBulkFixDialog";

const connection = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-test",
  apiKey: "key",
};

/** The provider's answers per block, in order; a block with none left fails, `null` answers empty. */
const answers = new Map<string, (string | null)[]>();
const { generate } = vi.hoisted(() => ({ generate: vi.fn() }));

vi.mock("@/lib/ai/provider", () => ({ generateWithProvider: generate }));
vi.mock("@/lib/ai/integrations", () => ({
  ai: { connection: () => connection },
  useAi: () => ({ items: [], selected: undefined, keys: {}, cloud: "ready" }),
  modelsFor: () => [],
  needsKey: () => false,
}));
vi.mock("@/lib/ai/cloud", () => ({ useAiCloud: () => undefined }));

const md = "<b>a</b>\n\nsecond ==b==";
const issues: Issue[] = [
  { line: 1, rule: "raw-html", message: "Raw HTML is stripped.", severity: "error" },
  { line: 3, rule: "highlight", message: "Highlights are not portable.", severity: "warning" },
];
const state: BulkFix = { groups: groupFixes(md, issues), text: md };
/** Presses the button that starts a pass: "Run" first, "Try again" for the ones after it. */
const run = () =>
  act(async () =>
    fireEvent.click(
      screen.queryByRole("button", { name: "Run" }) ??
        screen.getByRole("button", { name: "Try again" }),
    ),
  );

beforeEach(() => {
  answers.clear();
  generate.mockReset();
  generate.mockImplementation(
    async (_c: unknown, request: { text: string }, _s: unknown, onEvent: (e: unknown) => void) => {
      const answer = answers.get(request.text)?.shift();
      if (answer === undefined) throw new Error("The provider is down.");
      if (answer !== null) onEvent({ type: "text", text: answer });
    },
  );
});

const dialog = (onAccept: () => void) =>
  render(
    <AiBulkFixDialog
      state={state}
      profile="commonmark"
      checkConfig={DEFAULT_CONFIG}
      onClose={() => {}}
      onAccept={onAccept}
    />,
  );

describe("Fix all with AI", () => {
  it("asks once per block, carrying every problem in it, and offers the answer as a diff", async () => {
    answers.set("<b>a</b>", ["**a**"]);
    answers.set("second ==b==", ["second plain"]);
    const onAccept = vi.fn();
    dialog(onAccept);

    await run();

    expect(generate).toHaveBeenCalledTimes(2);
    const first = generate.mock.calls[0]![1] as { text: string; instruction: string };
    expect(first.text).toBe("<b>a</b>");
    expect(first.instruction).toContain("Raw HTML is stripped.");
    expect(first.instruction).toContain("Strict CommonMark");
    expect(screen.getAllByText(/removed, \d+ added/)).toHaveLength(2);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledWith([
      { from: state.groups[0]!.from, to: state.groups[0]!.to, insert: "**a**" },
      { from: state.groups[1]!.from, to: state.groups[1]!.to, insert: "second plain" },
    ]);
  });

  it("names the block that failed and keeps its change out of the accepted ones", async () => {
    answers.set("<b>a</b>", ["**a**"]);
    const onAccept = vi.fn();
    dialog(onAccept);

    await run();

    expect(await screen.findByText("The provider is down.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledWith([
      { from: state.groups[0]!.from, to: state.groups[0]!.to, insert: "**a**" },
    ]);
  });

  it("leaves out the blocks whose switch is off", async () => {
    answers.set("<b>a</b>", ["**a**"]);
    answers.set("second ==b==", ["second plain"]);
    const onAccept = vi.fn();
    dialog(onAccept);

    fireEvent.click(screen.getByRole("switch", { name: /Line 1/ }));
    await run();

    expect(generate).toHaveBeenCalledTimes(1);
    expect((generate.mock.calls[0]![1] as { text: string }).text).toBe("second ==b==");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledWith([
      { from: state.groups[1]!.from, to: state.groups[1]!.to, insert: "second plain" },
    ]);
  });

  it("does not offer to accept a block the AI left unchanged", async () => {
    answers.set("<b>a</b>", ["<b>a</b>"]);
    answers.set("second ==b==", ["second ==b=="]);
    const onAccept = vi.fn();
    dialog(onAccept);

    await run();

    expect(screen.getAllByText("No change needed.")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).not.toHaveBeenCalled();
  });

  describe("trying the batch again", () => {
    it("asks for every block again, and lets a new answer win", async () => {
      answers.set("<b>a</b>", ["**a**", "**a** rewritten"]);
      answers.set("second ==b==", ["second plain", "second plain rewritten"]);
      const onAccept = vi.fn();
      dialog(onAccept);
      await run();
      expect(generate).toHaveBeenCalledTimes(2);

      await run();

      expect(generate).toHaveBeenCalledTimes(4);
      fireEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(onAccept).toHaveBeenCalledTimes(1);
      expect(onAccept.mock.calls[0]![0]).toEqual([
        { from: state.groups[0]!.from, to: state.groups[0]!.to, insert: "**a** rewritten" },
        { from: state.groups[1]!.from, to: state.groups[1]!.to, insert: "second plain rewritten" },
      ]);
    });
  });

  describe("a fix that brings problems of its own", () => {
    it("leaves the block that would add a problem out of the batch, and says why", async () => {
      // both answers add the problem, so one second pass and the block stays out
      answers.set("<b>a</b>", ["Fixed, but [[a wiki link]]", "Still [[a wiki link]]"]);
      answers.set("second ==b==", ["second plain"]);
      const onAccept = vi.fn();
      dialog(onAccept);

      await run();

      expect(generate).toHaveBeenCalledTimes(3);
      expect(screen.getByRole("switch", { name: /Line 1/ })).not.toBeChecked();
      expect(screen.getByRole("switch", { name: /Line 3/ })).toBeChecked();
      expect(screen.getAllByText(/only work in Obsidian-style tools/).length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(onAccept).toHaveBeenCalledWith([
        { from: state.groups[1]!.from, to: state.groups[1]!.to, insert: "second plain" },
      ]);
    });

    it("accepts a block whose answer adds no problem", async () => {
      answers.set("<b>a</b>", ["a"]);
      answers.set("second ==b==", ["second plain"]);
      const onAccept = vi.fn();
      dialog(onAccept);

      await run();

      expect(screen.getByRole("switch", { name: /Line 1/ })).toBeChecked();
      fireEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(onAccept).toHaveBeenCalledTimes(1);
      expect(onAccept.mock.calls[0]![0]).toHaveLength(2);
    });

    it("lets the writer put a block that would add a problem back into the batch", async () => {
      answers.set("<b>a</b>", ["Fixed, but [[a wiki link]]", "Still [[a wiki link]]"]);
      answers.set("second ==b==", ["second plain"]);
      const onAccept = vi.fn();
      dialog(onAccept);

      await run();
      fireEvent.click(screen.getByRole("switch", { name: /Line 1/ }));

      expect(screen.getByRole("switch", { name: /Line 1/ })).toBeChecked();
      fireEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(onAccept).toHaveBeenCalledTimes(1);
      expect(onAccept.mock.calls[0]![0]).toHaveLength(2);
    });
  });
});

describe("an answer that brings problems of its own", () => {
  /** A table on Strict CommonMark: a model really did turn one into lines that ended in a
   *  trailing pair of spaces, and that must not reach the draft. */
  const table = "| Layer | Technology |\n| --- | --- |\n| Web | TanStack |";
  const tableState: BulkFix = {
    groups: groupFixes(table, [
      { line: 1, rule: "gfm-table", message: "Tables are a GFM extension.", severity: "warning" },
    ]),
    text: table,
  };
  const clean = "Layer - Technology\\\nWeb - TanStack";
  const tableDialog = (onAccept: () => void) =>
    render(
      <AiBulkFixDialog
        state={tableState}
        profile="commonmark"
        checkConfig={DEFAULT_CONFIG}
        onClose={() => {}}
        onAccept={onAccept}
      />,
    );

  it("asks again with the problems named, and accepts the second answer", async () => {
    answers.set(table, ["Layer - Technology  \nWeb - TanStack", clean]);
    const onAccept = vi.fn();
    tableDialog(onAccept);

    await run();

    expect(generate).toHaveBeenCalledTimes(2);
    const retry = generate.mock.calls[1]![1] as { text: string; instruction: string };
    expect(retry.text).toBe(table);
    expect(retry.instruction).toMatch(/Trailing spaces/);
    expect(retry.instruction).toMatch(/without introducing them/i);
    // the second answer uses a backslash, so nothing is left out and Accept takes one press
    expect(screen.getByRole("switch", { name: /Line 1/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledWith([
      { from: tableState.groups[0]!.from, to: tableState.groups[0]!.to, insert: clean },
    ]);
  });

  it("asks again only once when the second answer is just as bad", async () => {
    answers.set(table, ["Layer - Technology  \nWeb - TanStack", "Layer - Tech  \nWeb - TanStack"]);
    const onAccept = vi.fn();
    tableDialog(onAccept);

    await run();

    expect(generate).toHaveBeenCalledTimes(2);
    // still bad: left out, and one press is enough to put it back
    expect(screen.getByRole("switch", { name: /Line 1/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: /Line 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });
});
