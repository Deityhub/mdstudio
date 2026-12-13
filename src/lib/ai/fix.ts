import { fencedBlocks } from "../editor/blocks";
import { DEFAULT_CONFIG, type CheckConfig } from "../checker/config";
import { runChecks } from "../checker/run";
import { FEATURE_SUPPORT, type Issue } from "../markdown/markdown";
import { PROFILES, type Profile } from "../markdown/profiles";

/**
 * Checks where a rewrite of the text itself is the fix. The others need a decision from the writer
 * (a local image, a link to a file, a diagram) or are already fixed by an export option.
 */
const FIXABLE = new Set([
  "raw-html",
  "unclosed-html",
  "math",
  "alert",
  "highlight",
  "wiki-link",
  "container",
  "gfm-table",
  "gfm-task",
  "gfm-strike",
  "gfm-footnote",
  "missing-alt",
]);

/** The writer's own rules and the publication standards are described by their message, so any can be tried. */
export const canFix = (issue: Issue) => !!issue.group || FIXABLE.has(issue.rule);

/** One request can carry every check inside a single block: the block, where it sits, its checks. */
export type FixGroup = {
  text: string;
  from: number;
  to: number;
  /** The checks to fix, in document order. The first one's line labels the group. */
  issues: Issue[];
  line: number;
};

/**
 * The checks the AI can fix, grouped by the block they sit in, so one request can carry them
 * together. Groups are disjoint and in document order; checks with no text around them, or that
 * need a decision rather than a rewrite, are left out.
 */
export function groupFixes(md: string, issues: Issue[]): FixGroup[] {
  const byRange = new Map<string, FixGroup>();
  for (const issue of issues) {
    if (!canFix(issue)) continue;
    const target = fixTarget(md, issue);
    if (!target) continue;
    const key = `${target.from}:${target.to}`;
    const found = byRange.get(key);
    if (found) {
      found.issues.push(issue);
      found.line = Math.min(found.line, issue.line);
    } else byRange.set(key, { ...target, issues: [issue], line: issue.line });
  }
  // widest first, so a target overlapping another one is folded into it
  const sorted = [...byRange.values()].sort((a, b) => a.from - b.from || b.to - a.to);
  const groups: FixGroup[] = [];
  for (const g of sorted) {
    const last = groups[groups.length - 1];
    if (last && g.from < last.to) {
      last.to = Math.max(last.to, g.to);
      last.text = md.slice(last.from, last.to);
      last.issues.push(...g.issues);
      last.line = Math.min(last.line, g.line);
      continue;
    }
    groups.push({ ...g });
  }
  for (const g of groups) g.issues.sort((a, b) => a.line - b.line);
  return groups;
}

/** A block longer than this is cut to a window around the issue, so one request stays small. */
const WINDOW = 20;

/**
 * The part of the document to send for one issue: the front matter, the code block, or the
 * paragraph the issue's line is in, with where it sits so the answer can replace it. Null when the
 * line does not exist or is blank.
 */
export function fixTarget(
  md: string,
  issue: Issue,
): { text: string; from: number; to: number } | null {
  const lines = md.split("\n");
  const at = issue.line - 1;
  if (at < 0 || at >= lines.length) return null;
  const starts: number[] = [];
  let pos = 0;
  for (const l of lines) {
    starts.push(pos);
    pos += l.length + 1;
  }
  const lineOf = (offset: number) => {
    let i = starts.length - 1;
    while (i > 0 && starts[i]! > offset) i--;
    return i;
  };

  let first = at;
  let last = at;
  const close = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  const fence = fencedBlocks(md).find((f) => starts[at]! >= f.openFrom && starts[at]! <= f.end);
  if (close > 0 && at <= close) {
    first = 0;
    last = close;
  } else if (fence) {
    first = lineOf(fence.openFrom);
    last = lineOf(fence.end);
  } else {
    if (!lines[at]!.trim()) return null;
    while (first > 0 && lines[first - 1]!.trim()) first--;
    while (last < lines.length - 1 && lines[last + 1]!.trim()) last++;
    if (last - first + 1 > 2 * WINDOW + 1) {
      first = Math.max(first, at - WINDOW);
      last = Math.min(last, at + WINDOW);
    }
  }
  const text = lines.slice(first, last + 1).join("\n");
  return { text, from: starts[first]!, to: starts[first]! + text.length };
}

/** What each feature is called in the draft, for telling the AI to keep the rewrite portable. */
const FEATURE_NAMES: Record<keyof typeof FEATURE_SUPPORT, string> = {
  table: "GFM tables",
  task: "GFM task lists",
  strike: "~~strikethrough~~",
  footnote: "footnotes",
  alert: "GitHub alerts (: note : style blockquotes)",
  math: "$math$",
  mermaid: "Mermaid diagrams",
  highlight: "==highlights==",
  wikilink: "[[wiki links]]",
  html: "raw HTML",
};

/**
 * What the target profile does not render, from the table the checker and the toolbar already
 * share, so the instruction cannot disagree with what the panel reports. A trailing pair of
 * spaces is not a feature, but it is the trap a rewrite into plain lines falls into.
 */
function portabilityConstraints(profile: Profile): string {
  const label = PROFILES.find((p) => p.id === profile)?.label ?? profile;
  const banned = (Object.keys(FEATURE_SUPPORT) as (keyof typeof FEATURE_SUPPORT)[])
    .filter((f) => !FEATURE_SUPPORT[f][profile])
    .map((f) => FEATURE_NAMES[f]);
  const list = [...banned, "a trailing pair of spaces on a line"].join(", ");
  return (
    `Keep the rewrite portable: ${label} does not render ${list}, ` +
    "so the answer must use none of them. When you need a line break, end the line with a " +
    "backslash (\\), never with trailing spaces."
  );
}

const HINTS: Record<string, string> = {
  "missing-alt":
    " Write concise alt text (under 125 characters) for each image that has none, using only its file name, its address and the words around it. Do not describe what you cannot know. Leave images that already have alt text as they are.",
  "raw-html":
    " Replace the HTML with the equivalent Markdown. Where there is none, keep only its text.",
  "unclosed-html": " Close the tag, or replace the HTML with Markdown.",
  math: " Rewrite the formula in plain text or Unicode.",
  alert: " Rewrite the alert as an ordinary blockquote that starts with its label in bold.",
  highlight: " Replace the highlight with bold.",
  "wiki-link":
    " Rewrite each wiki link as an ordinary Markdown link to a relative page named in lower case with dashes and ending in .md.",
};

const MINIMAL =
  "Change as little as possible: keep the meaning, the wording and every other part exactly as it is, and do not add new content.";

/** What to ask the AI for one issue. The text itself is sent separately, as data. */
export function fixInstruction(issue: Issue, profile: Profile): string {
  const label = PROFILES.find((p) => p.id === profile)?.label ?? profile;
  return (
    `Fix this problem so the text works on ${label}: ${issue.message} ` +
    MINIMAL +
    ` ${portabilityConstraints(profile)}` +
    (HINTS[issue.rule] ?? "")
  );
}

/**
 * What to ask the AI for a whole group: every problem in the block, numbered, with each rule's
 * hint once. The block itself is sent separately, as data.
 */
export function fixAllInstruction(group: FixGroup, profile: Profile): string {
  const label = PROFILES.find((p) => p.id === profile)?.label ?? profile;
  const list = group.issues.map((i, k) => `${k + 1}) ${i.message}`).join(" ");
  const hints = [...new Set(group.issues.map((i) => HINTS[i.rule] ?? "").filter((h) => h))].join(
    "",
  );
  return `Fix these problems so the text works on ${label}: ${list} ${MINIMAL} ${portabilityConstraints(profile)}${hints}`;
}

/**
 * The problems an answer would add to the text it rewrites, so a fix that trades one problem for
 * another is shown instead of applied quietly. Lines are not compared (a rewrite may have a
 * different number of them), only what each rule finds: a rule finding more than it did before
 * contributes that many new problems, which is what the writer would see in the Checks panel.
 */
export function introducedIssues(
  text: string,
  answer: string,
  profile: Profile,
  config: CheckConfig = DEFAULT_CONFIG,
): Issue[] {
  const check = (md: string) => runChecks(md, profile, config).issues;
  const byRule = (issues: Issue[]) => {
    const tally = new Map<string, Issue[]>();
    for (const issue of issues) tally.set(issue.rule, [...(tally.get(issue.rule) ?? []), issue]);
    return tally;
  };
  const before = byRule(check(text));
  const after = byRule(check(answer));
  const added: Issue[] = [];
  for (const [rule, found] of after) {
    const extra = found.slice(before.get(rule)?.length ?? 0);
    added.push(...extra);
  }
  return added.sort((a, b) => a.line - b.line);
}

/**
 * What to add when an answer came back with problems of its own: name each one once (a rule that
 * fires ten times says its message once, or the dialog turns into a wall of red text) and restate
 * the job, so a second pass answers the original problem without the new ones.
 */
export function retryNote(added: Issue[]): string {
  const messages = [...new Set(added.map((i) => i.message))];
  if (!messages.length) return "";
  return ` Your previous rewrite introduced these problems: ${messages.join(" ")} Rewrite it again so the same problems are fixed without introducing them.`;
}
