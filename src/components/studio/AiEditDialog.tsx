import { useEffect, useMemo, useRef, useState } from "react";
import { Check, RefreshCw, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AI_ACTIONS, actionInstruction, cleanEdit, type AiActionId } from "@/lib/ai/actions";
import { introducedIssues, retryNote } from "@/lib/ai/fix";
import { ai, useAi } from "@/lib/ai/integrations";
import { generateWithProvider } from "@/lib/ai/provider";
import { diffLines, diffStats } from "@/lib/editor/diff";
import type { CheckConfig } from "@/lib/checker/config";
import type { Profile } from "@/lib/markdown/profiles";
import { AiPicker } from "./AiPicker";
import { DiffTable } from "./DiffTable";
import { Spinner } from "../ui/spinner";

/**
 * What to change: an action on a selection (the writer may need to add a language or an instruction),
 * or a ready-made `instruction` such as the fix for a check, with a `label` for the title.
 */
export type AiEdit = { text: string; action?: AiActionId; instruction?: string; label?: string };

/**
 * Runs one action on the selected text and shows the result as a diff. Nothing reaches the draft
 * until the writer accepts.
 */
export function AiEditDialog({
  edit,
  profile,
  checkConfig,
  onClose,
  onAccept,
}: {
  edit: AiEdit | null;
  /** The target platform, and the writer's rules, so a fix that adds a problem is named. */
  profile: Profile;
  checkConfig: CheckConfig;
  onClose: () => void;
  onAccept: (text: string) => void;
}) {
  useAi();
  const connection = ai.connection();
  const ready = !!connection;
  const action = AI_ACTIONS.find((a) => a.id === edit?.action);
  const needs = !edit?.instruction && action && "needs" in action ? action.needs : null;
  const instructionFor = () =>
    edit?.instruction ?? (edit?.action ? actionInstruction(edit.action, input) : null);
  const [input, setInput] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [acceptedAnyway, setAcceptedAnyway] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const run = async () => {
    if (!edit || abort.current || !connection) return;
    const instruction = instructionFor();
    if (!instruction) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setStarted(true);
    setError("");
    setResult("");
    // one answer, and — when it brings problems of its own — one second pass that names them
    let asking = instruction;
    let passes = 0;
    try {
      let answer = "";
      while (true) {
        answer = "";
        setResult("");
        await generateWithProvider(
          connection,
          { mode: "edit", instruction: asking, text: edit.text },
          controller.signal,
          (e) => {
            if (e.type !== "text") return;
            answer += e.text;
            setResult(answer);
          },
        );
        passes++;
        const fixed = cleanEdit(answer, edit.text);
        const brought = isFix ? introducedIssues(edit.text, fixed, profile, checkConfig) : [];
        if (!brought.length || passes > 1) break;
        asking = `${instruction}${retryNote(brought)}`;
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "AI generation failed.");
    } finally {
      abort.current = null;
      setBusy(false);
    }
  };

  // a new request starts clean; nothing is sent until the writer chooses the AI and presses Run
  const key = edit ? `${edit.action ?? edit.instruction}:${edit.text}` : "";
  useEffect(() => {
    abort.current?.abort();
    setInput("");
    setResult("");
    setError("");
    setStarted(false);
    setAcceptedAnyway(false);
    return () => abort.current?.abort();
  }, [key]);

  // a fix (an instruction the Checks panel asked for, not an open-ended writing request)
  const isFix = !!edit?.instruction && !edit?.action;
  const cleaned = result && edit ? cleanEdit(result, edit.text) : "";
  const rows = useMemo(
    () => (cleaned && edit ? diffLines(edit.text, cleaned) : []),
    [cleaned, edit],
  );
  const stats = diffStats(rows);
  // a fix (not an open-ended writing request) that would add problems to the draft
  const added = useMemo(
    () =>
      isFix && cleaned && cleaned !== edit.text
        ? introducedIssues(edit.text, cleaned, profile, checkConfig)
        : [],
    [isFix, cleaned, edit, profile, checkConfig],
  );
  const accept = () => {
    onAccept(cleaned);
    setAcceptedAnyway(false);
  };

  return (
    <Dialog open={edit !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] max-w-2xl flex-col [&_input]:text-base [&_input]:sm:text-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-5 text-primary" /> {edit?.label ?? action?.label}
          </DialogTitle>
          <DialogDescription>
            Review the change. Your draft stays as it is until you accept.
          </DialogDescription>
        </DialogHeader>
        <AiPicker disabled={busy} />
        {ready && needs && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <Label htmlFor="ai-edit-input">
                {needs === "language" ? "Translate into" : "What should it do?"}
              </Label>
              <Input
                id="ai-edit-input"
                value={input}
                disabled={busy}
                maxLength={1000}
                placeholder={needs === "language" ? "e.g. French" : "e.g. Make the tone friendlier"}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void run()}
              />
            </div>
          </div>
        )}
        {busy && (
          <p role="status" className="text-sm text-muted-foreground">
            <Spinner className="text-muted-foreground" text={result ? "Writing…" : "Fixing…"} />
          </p>
        )}
        {error && (
          <p role="alert" className="wrap-break-word text-sm text-destructive">
            {error}
          </p>
        )}
        {added.length > 0 && (
          <p role="alert" className="wrap-break-word text-sm text-destructive">
            This rewrite adds {added.length} problem{added.length === 1 ? "" : "s"}:{" "}
            {added.map((i) => i.message).join("; ")}
          </p>
        )}
        {cleaned && (
          <>
            <p className="text-xs text-muted-foreground">
              {stats.removed} line{stats.removed === 1 ? "" : "s"} removed, {stats.added} added
            </p>
            <DiffTable
              rows={rows}
              showAll
              follow={busy}
              left={edit?.instruction ? "Now" : "Selected text"}
              right="Suggestion"
            />
          </>
        )}
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={onClose}>
            Discard
          </Button>
          <div className="flex gap-2">
            {busy ? (
              <Button variant="outline" onClick={() => abort.current?.abort()}>
                <Square className="size-4" /> Stop
              </Button>
            ) : (
              <Button
                variant={started ? "outline" : "default"}
                disabled={!ready || !instructionFor()}
                onClick={() => void run()}
              >
                {started ? <RefreshCw className="size-4" /> : <Sparkles className="size-4" />}
                {started ? "Try again" : "Run"}
              </Button>
            )}
            <Button
              pending={busy}
              disabled={!cleaned}
              onClick={() =>
                added.length > 0 && !acceptedAnyway ? setAcceptedAnyway(true) : accept()
              }
            >
              <Check className="size-4" />
              {added.length > 0 ? (acceptedAnyway ? "Add them" : "Accept") : "Accept"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
