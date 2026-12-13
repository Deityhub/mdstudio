import { useEffect, useRef, useState } from "react";
import { Check, RefreshCw, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cleanEdit } from "@/lib/ai/actions";
import { fixAllInstruction, introducedIssues, retryNote, type FixGroup } from "@/lib/ai/fix";
import { ai, useAi } from "@/lib/ai/integrations";
import { generateWithProvider } from "@/lib/ai/provider";
import { diffLines, diffStats } from "@/lib/editor/diff";
import type { Change } from "@/lib/editor/editing";
import type { CheckConfig } from "@/lib/checker/config";
import type { Issue } from "@/lib/markdown/markdown";
import type { Profile } from "@/lib/markdown/profiles";
import { AiPicker } from "./AiPicker";
import { DiffTable } from "./DiffTable";

/** Every block the writer asked to fix, with the document the offsets belong to. */
export type BulkFix = { groups: FixGroup[]; text: string };

/**
 * Runs the AI over each block with portability problems, one request per block, and shows every
 * answer as a diff. The writer leaves a block out with its switch; nothing reaches the draft until
 * they accept, and the accepted blocks are then applied together.
 */
export function AiBulkFixDialog({
  state,
  profile,
  checkConfig,
  onClose,
  onAccept,
}: {
  state: BulkFix | null;
  profile: Profile;
  /** The writer's rules, so a block that would gain a problem can be left out. */
  checkConfig: CheckConfig;
  onClose: () => void;
  onAccept: (changes: Change[]) => void;
}) {
  useAi();
  const connection = ai.connection();
  const ready = !!connection;
  const groups = state?.groups ?? [];
  const [raw, setRaw] = useState<(string | undefined)[]>([]);
  const [errors, setErrors] = useState<(string | undefined)[]>([]);
  const [checked, setChecked] = useState<boolean[]>([]);
  const [added, setAdded] = useState<Issue[][]>([]);
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState(-1);
  const [started, setStarted] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const opened = useRef<BulkFix | null>(null);

  // a new batch starts clean; nothing is sent until the writer picks the AI and presses Run
  useEffect(() => {
    if (!state || state === opened.current) return;
    opened.current = state;
    abort.current?.abort();
    const n = state.groups.length;
    setRaw(Array.from({ length: n }, () => undefined));
    setErrors(Array.from({ length: n }, () => undefined));
    setChecked(Array.from({ length: n }, () => true));
    setAdded(Array.from({ length: n }, () => []));
    setBusy(false);
    setCurrent(-1);
    setStarted(false);
  }, [state]);
  useEffect(() => () => abort.current?.abort(), []);

  const cleaned = (i: number) => {
    const g = groups[i];
    const answer = raw[i];
    if (!g || answer === undefined) return null;
    return answer.trim() ? cleanEdit(answer, g.text) : null;
  };

  const run = async () => {
    if (!state || abort.current || !connection) return;
    const n = state.groups.length;
    // "Try again" starts the batch over: every block is asked again, and the ones the safety net
    // left out go back in so the new answers can speak for themselves
    const again = started;
    const answers = again
      ? Array.from({ length: n }, () => undefined as string | undefined)
      : [...raw];
    const failures = again
      ? Array.from({ length: n }, () => undefined as string | undefined)
      : [...errors];
    const addedRows = again
      ? Array.from({ length: n }, () => [] as Issue[])
      : added.map((a) => [...a]);
    const include = again ? Array.from({ length: n }, () => true) : [...checked];
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setStarted(true);

    /** One pass at a block of text, so the instruction can change between the two of them. */
    const attempt = async (instruction: string, text: string) => {
      let answer = "";
      await generateWithProvider(
        connection,
        { mode: "edit", instruction, text },
        controller.signal,
        (e) => e.type === "text" && (answer += e.text),
      );
      return answer;
    };

    for (let i = 0; i < n; i++) {
      // a block left out, or one that already has an answer, is not asked for again
      const group = state.groups[i]!;
      if (!group || !include[i] || answers[i] !== undefined) continue;
      setCurrent(i);
      const base = fixAllInstruction(group, profile);
      try {
        let answer = await attempt(base, group.text);
        let fixed = answer.trim() ? cleanEdit(answer, group.text) : null;
        let brought =
          fixed && fixed !== group.text
            ? introducedIssues(group.text, fixed, profile, checkConfig)
            : [];
        // one second pass, with the problems it brought named, so it answers for them itself
        if (brought.length) {
          answer = await attempt(`${base}${retryNote(brought)}`, group.text);
          fixed = answer.trim() ? cleanEdit(answer, group.text) : null;
          brought =
            fixed && fixed !== group.text
              ? introducedIssues(group.text, fixed, profile, checkConfig)
              : [];
        }
        answers[i] = answer;
        failures[i] = undefined;
        addedRows[i] = brought;
        // a block that would still add problems stays out of the accepted batch, for the writer
        if (brought.length) include[i] = false;
      } catch (e) {
        if (controller.signal.aborted) break;
        failures[i] = e instanceof Error ? e.message : "AI generation failed.";
        addedRows[i] = [];
      }
      setRaw([...answers]);
      setErrors([...failures]);
      setAdded(addedRows.map((a) => [...a]));
      setChecked([...include]);
    }
    abort.current = null;
    setBusy(false);
    setCurrent(-1);
  };

  /** The changes to apply: every checked block whose answer differs from what is there now. */
  const pending: Change[] = groups.flatMap((g, i) => {
    const answer = cleaned(i);
    return checked[i] && answer !== null && answer !== g.text
      ? [{ from: g.from, to: g.to, insert: answer }]
      : [];
  });
  const fixed = groups.filter(
    (_, i) => cleaned(i) !== null && cleaned(i) !== groups[i]!.text,
  ).length;

  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] max-w-2xl flex-col gap-3 sm:max-h-[90dvh] [&_input]:text-base [&_input]:sm:text-sm">
        <DialogHeader className="pr-12">
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-primary" /> Fix all with AI
          </DialogTitle>
          <DialogDescription>
            Review each block. Your draft stays as it is until you accept.
          </DialogDescription>
        </DialogHeader>
        <AiPicker disabled={busy} />
        {groups.length > 0 && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {fixed} of {groups.length} block{groups.length === 1 ? "" : "s"} changed
            {added.some((a) => a?.length)
              ? ` · ${added.filter((a) => a?.length).length} left out for adding problems`
              : ""}
          </div>
        )}
        {busy && (
          <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner
              className="size-4 shrink-0 w-full"
              text={
                current >= 0
                  ? `Fixing block ${current + 1} of ${groups.length} · Working on the checks on line ${groups[current]?.line}…`
                  : "Writing…"
              }
            />
          </div>
        )}
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {groups.map((g, i) => {
            const answer = cleaned(i);
            const rows = answer !== null ? diffLines(g.text, answer) : [];
            const stats = answer !== null ? diffStats(rows) : null;
            return (
              <li
                key={`${g.from}:${g.to}`}
                className="rounded-md border border-border bg-card p-2.5"
              >
                <div className="flex items-start gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex justify-between">
                      <Label htmlFor={`bulk-fix-${g.from}`} className="block text-sm font-medium">
                        Line {g.line} · {g.issues.length} problem
                        {g.issues.length === 1 ? "" : "s"}
                      </Label>

                      <Switch
                        id={`bulk-fix-${g.from}`}
                        checked={checked[i] ?? false}
                        disabled={busy}
                        onCheckedChange={(v) =>
                          setChecked((all) => all.map((x, k) => (k === i ? v : x)))
                        }
                        className="mt-0.5"
                      />
                    </div>
                    <ul className="space-y-0.5">
                      {g.issues.map((issue, k) => (
                        <li key={k} className="text-xs/snug text-muted-foreground">
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                    {errors[i] && (
                      <p role="alert" className="wrap-break-word text-xs text-destructive">
                        {errors[i]}
                      </p>
                    )}
                    {added[i]?.length ? (
                      <p role="alert" className="wrap-break-word text-xs text-destructive">
                        Would add {added[i].length} problem{added[i].length === 1 ? "" : "s"}:{" "}
                        {added[i].map((issue) => issue.message).join("; ")} Left out until you put
                        it back.
                      </p>
                    ) : null}
                    {answer !== null &&
                      (answer === g.text ? (
                        <p className="text-xs text-muted-foreground">No change needed.</p>
                      ) : (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            {stats!.removed} line{stats!.removed === 1 ? "" : "s"} removed,{" "}
                            {stats!.added} added
                          </p>
                          <DiffTable rows={rows} showAll left="Now" right="Suggestion" />
                        </div>
                      ))}
                  </div>
                </div>
              </li>
            );
          })}
          {groups.length === 0 && (
            <li className="py-8 text-center text-sm text-muted-foreground">
              Nothing here the AI can fix.
            </li>
          )}
        </ul>
        <DialogFooter className="gap-2 flex-row sm:justify-between justify-between">
          <Button variant="outline" onClick={onClose} className="self-start sm:self-center">
            Discard
          </Button>
          <div className="flex gap-2 w-auto">
            {busy ? (
              <Button variant="outline" onClick={() => abort.current?.abort()}>
                <Square className="size-4" /> Stop
              </Button>
            ) : (
              <Button
                loading={busy}
                variant={started ? "outline" : "default"}
                disabled={!ready || groups.length === 0}
                onClick={() => void run()}
              >
                {started ? <RefreshCw className="size-4" /> : <Sparkles className="size-4" />}
                {started ? "Try again" : "Run"}
              </Button>
            )}
            <Button
              pending={busy}
              disabled={pending.length === 0}
              onClick={() => onAccept(pending)}
            >
              <Check className="size-4" /> Accept
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
