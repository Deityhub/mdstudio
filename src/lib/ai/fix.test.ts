import { describe, expect, it } from "vitest";
import type { Issue } from "../markdown/markdown";
import { DEFAULT_CONFIG } from "../checker/config";
import {
  canFix,
  fixAllInstruction,
  fixInstruction,
  fixTarget,
  groupFixes,
  introducedIssues,
  retryNote,
} from "./fix";

const issue = (rule: string, line: number, extra: Partial<Issue> = {}): Issue => ({
  rule,
  line,
  message: "A problem.",
  severity: "warning",
  ...extra,
});

describe("which checks the AI can help with", () => {
  it("offers help for rewrites of syntax, alt text and the writer's own rules", () => {
    for (const rule of ["raw-html", "math", "alert", "highlight", "wiki-link", "missing-alt"])
      expect(canFix(issue(rule, 1))).toBe(true);
    expect(canFix(issue("anything", 1, { group: "custom" }))).toBe(true);
    expect(canFix(issue("anything", 1, { group: "standard" }))).toBe(true);
  });
  it("leaves out what only the writer can decide or a rule already fixes", () => {
    for (const rule of ["local-image", "data-image", "local-link", "mermaid", "checks-config"])
      expect(canFix(issue(rule, 1))).toBe(false);
  });
});

describe("the text sent for one issue", () => {
  const md = "Intro\n\nLine <b>one</b>\nline two\n\nTail";
  it("is the paragraph around the issue, with its place in the document", () => {
    const t = fixTarget(md, issue("raw-html", 3))!;
    expect(t.text).toBe("Line <b>one</b>\nline two");
    expect(md.slice(t.from, t.to)).toBe(t.text);
  });
  it("takes the last block when the text has no final newline", () => {
    const t = fixTarget(md, issue("raw-html", 6))!;
    expect(t.text).toBe("Tail");
    expect(md.slice(t.from, t.to)).toBe("Tail");
  });
  it("takes a whole code block, blank lines and all", () => {
    const code = "x\n\n```html\n<b>a</b>\n\n<i>b</i>\n```\n\ny";
    const t = fixTarget(code, issue("raw-html", 4))!;
    expect(t.text).toBe("```html\n<b>a</b>\n\n<i>b</i>\n```");
  });
  it("takes the whole front matter for a line inside it", () => {
    const fm = "---\ntitle: T\ntags: []\n---\n\nBody";
    const t = fixTarget(fm, issue("x", 3, { group: "custom" }))!;
    expect(t.text).toBe("---\ntitle: T\ntags: []\n---");
  });
  it("sends only a window of a very long block", () => {
    const long = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n");
    const t = fixTarget(long, issue("raw-html", 150))!;
    const lines = t.text.split("\n");
    expect(lines.length).toBeLessThanOrEqual(41);
    expect(lines).toContain("line 150");
    expect(long.slice(t.from, t.to)).toBe(t.text);
  });
  it("finds nothing for a line that is not there or is blank", () => {
    expect(fixTarget(md, issue("raw-html", 99))).toBeNull();
    expect(fixTarget(md, issue("raw-html", 2))).toBeNull();
  });
});

describe("what the AI is asked to do", () => {
  it("names the problem and the target, and asks for the smallest change", () => {
    const text = fixInstruction(
      issue("raw-html", 1, { message: "Raw HTML is stripped." }),
      "commonmark",
    );
    expect(text).toContain("Raw HTML is stripped.");
    expect(text).toContain("Strict CommonMark");
    expect(text).toMatch(/as little as possible/i);
  });
  it("asks for alt text from the name and the surrounding words, not from guessing the picture", () => {
    const text = fixInstruction(issue("missing-alt", 1), "gfm-extended");
    expect(text).toMatch(/alt text/i);
    expect(text).toMatch(/file name/i);
    expect(text).toMatch(/do not describe what you cannot know/i);
  });
});

describe("grouping the fixable checks by block, for fixing many at once", () => {
  it("carries two checks in the same block in one group", () => {
    const md = "Intro\n\n<b>raw</b> and <i>more</i>\nline two\n\nTail";
    const groups = groupFixes(md, [issue("raw-html", 3), issue("highlight", 4)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.text).toBe("<b>raw</b> and <i>more</i>\nline two");
    expect(md.slice(groups[0]!.from, groups[0]!.to)).toBe(groups[0]!.text);
    expect(groups[0]!.issues.map((i) => i.rule)).toEqual(["raw-html", "highlight"]);
  });
  it("keeps one group per block, in document order", () => {
    const md = "Tail\n\n<b>one</b>\n\nmiddle\n\n==two==\n\nEnd";
    const groups = groupFixes(md, [issue("highlight", 7), issue("raw-html", 3)]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.text).toBe("<b>one</b>");
    expect(groups[1]!.text).toBe("==two==");
    expect(groups[0]!.from).toBeLessThan(groups[1]!.from);
    for (const g of groups) expect(md.slice(g.from, g.to)).toBe(g.text);
  });
  it("skips what the AI cannot fix and a line with no text around it", () => {
    const md = "Intro\n\nLine <b>one</b>\nline two\n\nTail";
    const groups = groupFixes(md, [
      issue("local-image", 3),
      issue("raw-html", 2),
      issue("raw-html", 3),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.issues).toHaveLength(1);
    expect(groups[0]!.text).toBe("Line <b>one</b>\nline two");
  });
  it("keeps the front matter apart from the body", () => {
    const md = "---\ntitle: T\n---\n\nBody <b>x</b>";
    const groups = groupFixes(md, [
      issue("anything", 3, { group: "custom" }),
      issue("raw-html", 5),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.text).toBe("---\ntitle: T\n---");
    expect(groups[1]!.text).toBe("Body <b>x</b>");
    expect(groups[0]!.issues).toHaveLength(1);
    expect(groups[1]!.issues).toHaveLength(1);
  });
  it("merges overlapping blocks into one request", () => {
    const md = "---\ntitle: T\n---\nBody <b>x</b>";
    const groups = groupFixes(md, [
      issue("anything", 3, { group: "custom" }),
      issue("raw-html", 4),
    ]);
    expect(groups).toHaveLength(1);
    expect(md.slice(groups[0]!.from, groups[0]!.to)).toBe(groups[0]!.text);
    expect(groups[0]!.issues).toHaveLength(2);
  });
  it("has nothing to do for an empty list", () => {
    expect(groupFixes("text", [])).toEqual([]);
  });
});

describe("asking the AI to fix a whole group at once", () => {
  it("numbers every problem in the block and names the target", () => {
    const md = "<b>a</b>\n<b>b</b>";
    const [g] = groupFixes(md, [
      issue("raw-html", 1, { message: "Raw HTML is stripped." }),
      issue("raw-html", 2, { message: "Raw HTML is stripped." }),
    ]);
    const text = fixAllInstruction(g!, "commonmark");
    expect(text).toContain("Strict CommonMark");
    expect(text).toContain("1) Raw HTML is stripped. 2) Raw HTML is stripped.");
    expect(text).toMatch(/as little as possible/i);
  });
  it("carries each rule's hint once", () => {
    const md = "<b>a</b>\n<i>b</i>";
    const [g] = groupFixes(md, [issue("raw-html", 1), issue("raw-html", 2)]);
    const text = fixAllInstruction(g!, "gfm-no-html");
    expect(text.match(/Replace the HTML with the equivalent Markdown/g)).toHaveLength(1);
  });
  it("joins the hints of different rules in one block", () => {
    const md = "==hi== and [[Page]]";
    const [g] = groupFixes(md, [issue("highlight", 1), issue("wiki-link", 1)]);
    const text = fixAllInstruction(g!, "wiki-notes");
    expect(text).toMatch(/bold/);
    expect(text).toMatch(/\.md/);
  });
});

describe("a fix that brings problems of its own", () => {
  it("says nothing when the rewrite leaves the same problems or fewer", () => {
    expect(introducedIssues("Raw <b>html</b>", "Raw html", "commonmark", DEFAULT_CONFIG)).toEqual(
      [],
    );
    expect(
      introducedIssues("<b>a</b> and <b>b</b>", "a and b", "commonmark", DEFAULT_CONFIG),
    ).toEqual([]);
  });
  it("names a problem the answer added", () => {
    const added = introducedIssues(
      "Raw <b>html</b>",
      "Fixed it with [[a wiki link]]",
      "commonmark",
      DEFAULT_CONFIG,
    );
    expect(added.map((i) => i.rule)).toEqual(["wiki-link"]);
    expect(added[0]!.message).toBeTruthy();
  });
  it("counts more of the same problem as new, and knows when there is less", () => {
    const added = introducedIssues(
      "<b>one</b>",
      "<b>one</b> and <b>two</b>",
      "commonmark",
      DEFAULT_CONFIG,
    );
    // every kind of problem in the answer that was not there before
    expect(new Set(added.map((i) => i.rule))).toEqual(new Set(["raw-html"]));
    expect(added.length).toBeGreaterThan(0);
    // and fewer of them is not a problem to report
    expect(
      introducedIssues("<b>a</b> and <b>b</b>", "a and b", "commonmark", DEFAULT_CONFIG),
    ).toEqual([]);
  });
  it("knows what the target profile renders", () => {
    // a highlight is only a problem where it is not rendered, so on wiki-notes it is not
    expect(introducedIssues("x", "==mark==", "wiki-notes", DEFAULT_CONFIG)).toEqual([]);
    // a wiki link is not rendered by GFM extended, so it is
    const wiki = introducedIssues("plain text", "[[Page]]", "gfm-extended", DEFAULT_CONFIG);
    expect(wiki.map((i) => i.rule)).toEqual(["wiki-link"]);
  });
  it("says nothing about a rule the writer turned off", () => {
    const off = structuredClone(DEFAULT_CONFIG);
    off.builtin = { ...off.builtin, "wiki-link": { enabled: false } };
    expect(introducedIssues("x", "[[Page]]", "commonmark", off)).toEqual([]);
  });
  it("is not thrown by a rewrite on a different number of lines", () => {
    const added = introducedIssues("a\nb\nc", "one <i>line</i>", "commonmark", DEFAULT_CONFIG);
    expect(added.length).toBeGreaterThan(0);
    expect(new Set(added.map((i) => i.rule))).toEqual(new Set(["raw-html"]));
    // a rule that was already reported on a nearby line is not counted again
    expect(
      introducedIssues("a <i>x</i>\n\nb", "one <i>line</i>", "commonmark", DEFAULT_CONFIG),
    ).toEqual([]);
  });
});

describe("keeping the rewrite portable", () => {
  it("names what the target profile does not render, and never a trailing pair of spaces", () => {
    const text = fixInstruction(issue("gfm-table", 1), "commonmark");
    expect(text).toMatch(/portable/i);
    expect(text).toMatch(/table/i);
    expect(text).toMatch(/backslash/i);
    expect(text).toMatch(/never with trailing spaces/i);
  });
  it("leaves out what that profile does render", () => {
    const text = fixAllInstruction(
      groupFixes("| a |", [issue("gfm-table", 1)])[0]!,
      "gfm-extended",
    );
    // a table renders on GFM extended, so it must not be forbidden
    expect(text).not.toMatch(/do not use tables/i);
    expect(text).toMatch(/GFM extended/);
  });
  it("carries the constraint in both the one-issue and the whole-block request", () => {
    for (const text of [
      fixInstruction(issue("raw-html", 1), "gfm-no-html"),
      fixAllInstruction(groupFixes("<b>x</b>", [issue("raw-html", 1)])[0]!, "gfm-no-html"),
    ]) {
      expect(text).toMatch(/portable/i);
      expect(text).toMatch(/backslash/i);
    }
  });
});

describe("asking again for the same fix", () => {
  it("names each new problem once and says what it must still do", () => {
    const trailing = issue("trailing-break", 1, {
      message: "Trailing spaces for line breaks are invisible and often trimmed.",
    });
    const note = retryNote([trailing, trailing, { ...trailing, line: 3 }]);
    expect(note.match(/Trailing spaces for line breaks/g)).toHaveLength(1);
    expect(note).toMatch(/without (adding|introducing) them/i);
  });
  it("carries the problems of different kinds", () => {
    const note = retryNote([
      issue("trailing-break", 1, { message: "Trailing spaces for line breaks are invisible." }),
      issue("raw-html", 2, { message: "Raw HTML is stripped." }),
    ]);
    expect(note).toMatch(/Trailing spaces/);
    expect(note).toMatch(/Raw HTML/);
  });
  it("says nothing when there is nothing to name", () => {
    expect(retryNote([])).toBe("");
  });
});
