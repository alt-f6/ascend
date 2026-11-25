"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Flag,
  LayoutGrid,
  Lightbulb,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MathText } from "@/components/math-text";
import { OptionRow, Stimulus, type OptionState } from "@/components/question-view";
import { Chip, DifficultyChip } from "@/components/bits";
import { cn } from "@/lib/utils";
import { flush, getDB, mutate, useDB, useSaveError } from "@/lib/store";
import { goTo, isExamLike, isTimeUp, remainingMs, submitSession, tick, updateResponse } from "@/lib/session";
import { acceptedKeys, parseNumeric, satResponseLength } from "@/lib/grading";
import { formatClock } from "@/lib/ids";
import { skillLabel } from "@/lib/taxonomy";
import type { Confidence, QuestionResponse, Session } from "@/lib/types";

const CONF: { id: Confidence; label: string; key: string }[] = [
  { id: "confident", label: "Confident", key: "1" },
  { id: "unsure", label: "Unsure", key: "2" },
  { id: "guessed", label: "Guessed", key: "3" },
];

function isTypingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

export default function PracticePlayer() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB()!;
  const saveError = useSaveError();
  const session = db.sessions[id];
  const [gridOpen, setGridOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [eliminateMode, setEliminateMode] = useState(false);
  const [hideTimer, setHideTimer] = useState(false);
  const [flagInput, setFlagInput] = useState("");
  const [flagOpen, setFlagOpen] = useState(false);
  const submittingRef = useRef(false);
  const sampleTime = useRef<(() => void) | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const patchSession = useCallback(
    (fn: (s: Session) => Session) =>
      mutate((d) => {
        const s = d.sessions[id];
        if (!s) return d;
        const n = fn(s);
        return n === s ? d : { ...d, sessions: { ...d.sessions, [id]: n } };
      }),
    [id],
  );

  const doSubmit = useCallback(
    async (auto = false) => {
      if (submittingRef.current) return;
      sampleTime.current?.();
      submittingRef.current = true;
      setSubmitting(true);
      mutate((d) => submitSession(d, id, { auto }));
      if (!(await flush())) {
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }
      if (getDB()?.sessions[id]?.autoSubmitted) toast.info("Time is up — your session was submitted automatically.");
      router.replace(`/results/${id}`);
    },
    [id, router],
  );

  const status = session?.status;
  useEffect(() => {
    if (status !== "in_progress") return;
    let last = performance.now();
    let active = document.visibilityState === "visible" && document.hasFocus();
    const sample = () => {
      const now = performance.now();
      const delta = now - last;
      last = now;
      if (active) patchSession((s) => tick(s, delta));
    };
    const check = () => {
      sample();
      const s = getDB()?.sessions[id];
      if (s && isTimeUp(s)) void doSubmit(true);
    };
    const onVisibility = () => {
      check();
      active = document.visibilityState === "visible" && document.hasFocus();
    };
    const suspend = () => {
      sample();
      active = false;
    };
    const resume = () => {
      last = performance.now();
      onVisibility();
    };
    sampleTime.current = sample;
    const interval = setInterval(check, 1000);
    window.addEventListener("focus", onVisibility);
    window.addEventListener("blur", onVisibility);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("freeze", suspend);
    document.addEventListener("resume", resume);
    check();
    return () => {
      sampleTime.current = null;
      clearInterval(interval);
      window.removeEventListener("focus", onVisibility);
      window.removeEventListener("blur", onVisibility);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("freeze", suspend);
      document.removeEventListener("resume", resume);
    };
  }, [status, id, patchSession, doSubmit]);

  useEffect(() => {
    if (status === "submitted" && session?.autoSubmitted && !submittingRef.current && !saveError) {
      void flush().then((saved) => {
        if (saved) router.replace(`/results/${id}`);
      });
    }
  }, [status, session?.autoSubmitted, id, router, saveError]);

  const qid = session?.questionIds[session.currentIndex];
  const q = qid ? db.questions[qid] : undefined;
  const r: QuestionResponse | undefined = qid ? session?.responses[qid] : undefined;
  const examLike = session ? isExamLike(session) : true;

  const setResp = useCallback(
    (patch: Partial<QuestionResponse>) => {
      if (!qid) return;
      patchSession((s) => updateResponse(s, qid, patch));
    },
    [qid, patchSession],
  );

  const select = useCallback(
    (optId: string) => {
      if (!r) return;
      if (eliminateMode) {
        const el = r.eliminated.includes(optId) ? r.eliminated.filter((x) => x !== optId) : [...r.eliminated, optId];
        setResp({ eliminated: el, ...(r.answer === optId && !r.eliminated.includes(optId) ? { answer: null } : {}) });
        return;
      }
      setResp({ answer: r.answer === optId ? null : optId, eliminated: r.eliminated.filter((x) => x !== optId) });
    },
    [r, eliminateMode, setResp],
  );

  const nav = useCallback((delta: number) => {
    sampleTime.current?.();
    patchSession((s) => goTo(s, s.currentIndex + delta));
  }, [patchSession]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!session || session.status !== "in_progress" || !q || !r || e.repeat) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (confirmOpen || gridOpen || flagOpen) return;
      const k = e.key;
      if (k === "ArrowRight") nav(1);
      else if (k === "ArrowLeft") nav(-1);
      else if (k.toLowerCase() === "m") setResp({ marked: !r.marked });
      else if (k.toLowerCase() === "e" && q.type === "mcq") setEliminateMode((v) => !v);
      else if (k.toLowerCase() === "g") setGridOpen(true);
      else if (["1", "2", "3"].includes(k)) {
        const c = CONF[Number(k) - 1].id;
        setResp({ confidence: r.confidence === c ? null : c });
      } else if (q.type === "mcq" && /^[a-f]$/i.test(k)) {
        const opt = q.options?.find((o) => o.id === k.toUpperCase());
        if (opt) select(opt.id);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, q, r, nav, setResp, select, confirmOpen, gridOpen, flagOpen]);

  if (!session) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">This practice session does not exist.</p>
        <Button asChild variant="outline">
          <Link href="/practice">Back to Practice Library</Link>
        </Button>
      </div>
    );
  }
  if (submitting || isTimeUp(session)) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">Submitting and grading…</div>;
  }
  if (session.status === "submitted") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">This session has already been submitted.</p>
        <Button asChild>
          <Link href={`/results/${session.id}`}>View results</Link>
        </Button>
      </div>
    );
  }
  if (!q || !r) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">A question in this session is missing from the database.</p>
        <Button onClick={() => void doSubmit()}>Submit what is available</Button>
      </div>
    );
  }

  const total = session.questionIds.length;
  const idx = session.currentIndex;
  const remaining = remainingMs(session);
  const answeredCount = session.questionIds.filter((x) => session.responses[x]?.answer?.trim()).length;
  const markedCount = session.questionIds.filter((x) => session.responses[x]?.marked).length;
  const hasStimulus = Boolean(q.passage || q.secondaryPassage || q.table || q.graph);
  const lowTime = remaining !== null && remaining < 5 * 60_000;
  const practiceTheme = db.settings.practiceTheme;
  const parsed = q.type === "spr" && r.answer ? parseNumeric(r.answer) : null;
  const tooLong = parsed && q.gradingTolerance === undefined && parsed.raw.length > satResponseLength(parsed.raw);

  const optState = (oid: string): OptionState => {
    if (r.eliminated.includes(oid)) return "eliminated";
    if (r.answer === oid) return "selected";
    return "default";
  };

  const addFlag = () => {
    const w = flagInput.trim();
    if (!w) return;
    if (!r.flaggedWords.some((x) => x.toLowerCase() === w.toLowerCase())) setResp({ flaggedWords: [...r.flaggedWords, w] });
    setFlagInput("");
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Top bar */}
      <header className="sticky top-0 z-20 grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-border bg-background px-3 md:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Save and exit"
            title="Save and exit (progress is kept)"
            onClick={async () => {
              sampleTime.current?.();
              if (await flush()) router.push("/practice");
            }}
          >
            <X />
          </Button>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{session.title}</div>
            <div className="text-[11px] text-muted-foreground">
              {examLike ? "Exam mode" : "Learning mode"} · {saveError ? "unsaved changes" : "autosave"}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-center">
          {remaining !== null ? (
            <>
              <div className={cn("tnum text-lg font-semibold", lowTime && "text-error", hideTimer && "invisible")} aria-live="off">
                {formatClock(remaining)}
              </div>
              <button className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setHideTimer((v) => !v)}>
                {hideTimer ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
                {hideTimer ? "Show" : "Hide"}
              </button>
            </>
          ) : (
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Clock className="size-3.5" /> <span className="tnum">{formatClock(session.elapsedMs)}</span>
              <span className="text-[11px]">untimed</span>
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Toggle practice theme"
            title="Toggle light/dark test interface"
            onClick={() => mutate((d) => ({ ...d, settings: { ...d.settings, practiceTheme: d.settings.practiceTheme === "dark" ? "light" : "dark" } }))}
          >
            {practiceTheme === "dark" ? <Sun /> : <Moon />}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
            Submit
          </Button>
        </div>
      </header>

      {/* Body */}
      <div className={cn("flex-1", hasStimulus ? "grid md:grid-cols-2" : "")}>
        {hasStimulus && (
          <div className="border-b border-border p-5 md:max-h-[calc(100vh-7.5rem)] md:overflow-y-auto md:border-r md:border-b-0 md:p-8">
            <Stimulus q={q} className="mx-auto max-w-2xl" />
          </div>
        )}
        <div className={cn("p-5 md:p-8", hasStimulus ? "md:max-h-[calc(100vh-7.5rem)] md:overflow-y-auto" : "mx-auto w-full max-w-3xl")}>
          {/* Question header strip */}
          <div className="mb-4 flex items-center justify-between gap-2 rounded-md bg-muted px-2 py-1.5">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded bg-foreground text-sm font-semibold text-background tnum">{idx + 1}</span>
              <button
                onClick={() => setResp({ marked: !r.marked })}
                className={cn("flex items-center gap-1 rounded px-1.5 py-1 text-xs hover:bg-background/60", r.marked && "text-warning")}
                aria-pressed={r.marked}
                title="Mark for review (M)"
              >
                {r.marked ? <BookmarkCheck className="size-4" /> : <Bookmark className="size-4" />}
                Mark for Review
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {!examLike && (
                <>
                  <DifficultyChip d={q.difficulty} />
                  <Chip className="hidden sm:inline-flex">{skillLabel(q.skillId)}</Chip>
                </>
              )}
              {q.unofficial && <Chip title="AI-generated or non-College Board question">Unofficial</Chip>}
              {q.type === "mcq" && (
                <button
                  onClick={() => setEliminateMode((v) => !v)}
                  aria-pressed={eliminateMode}
                  title="Answer elimination (E)"
                  className={cn(
                    "rounded border px-1.5 py-0.5 text-xs font-semibold",
                    eliminateMode ? "border-brand bg-brand/15 text-brand" : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className="line-through">ABC</span>
                </button>
              )}
            </div>
          </div>

          {/* Non-stimulus math questions show their passage inline (none here); prompt: */}
          <MathText block text={q.prompt} className={cn("text-[15px] leading-relaxed", q.section === "rw" && "passage text-base")} />

          <div className="mt-5">
            {q.type === "mcq" ? (
              <div className="flex flex-col gap-2.5" role="group" aria-label="Answer choices">
                {(q.options ?? []).map((o) => (
                  <OptionRow
                    key={o.id}
                    id={o.id}
                    text={o.text}
                    state={optState(o.id)}
                    eliminateMode={eliminateMode}
                    onSelect={() => select(o.id)}
                    onEliminate={() => {
                      const el = r.eliminated.includes(o.id) ? r.eliminated.filter((x) => x !== o.id) : [...r.eliminated, o.id];
                      setResp({ eliminated: el, ...(r.answer === o.id ? { answer: null } : {}) });
                    }}
                  />
                ))}
              </div>
            ) : (
              <div className="max-w-xs">
                <label htmlFor="spr" className="text-xs text-muted-foreground">
                  Your answer
                </label>
                <Input
                  id="spr"
                  autoComplete="off"
                  spellCheck={false}
                  value={r.answer ?? ""}
                  onChange={(e) => setResp({ answer: e.target.value })}
                  className="mt-1 h-11 text-lg tnum"
                  placeholder="e.g. 5/3, -0.5"
                />
                <div className="mt-1.5 min-h-5 text-xs text-muted-foreground">
                  {r.answer ? (
                    tooLong ? (
                      <span className="text-warning">Use at most {satResponseLength(parsed.raw)} characters for this SAT response.</span>
                    ) : parsed ? (
                      <span>
                        Answer preview: <MathText text={parsed.den === 1 || parsed.decimals !== null ? `$${r.answer.replace("−", "-")}$` : `$\\frac{${parsed.num < 0 ? "-" : ""}${Math.abs(parsed.num)}}{${parsed.den}}$`} />
                      </span>
                    ) : (
                      <span className="text-warning">Not a valid entry. Use integers, decimals, or fractions like 5/3.</span>
                    )
                  ) : (
                    "Fractions, decimals and negatives are accepted. Mixed numbers are not."
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Confidence */}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Confidence</span>
            {CONF.map((c) => (
              <button
                key={c.id}
                onClick={() => setResp({ confidence: r.confidence === c.id ? null : c.id })}
                aria-pressed={r.confidence === c.id}
                className={cn(
                  "h-7 rounded-md border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  r.confidence === c.id
                    ? c.id === "confident"
                      ? "border-success bg-success/15 text-success"
                      : c.id === "unsure"
                        ? "border-warning bg-warning/15 text-warning"
                        : "border-error bg-error/15 text-error"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
                title={`${c.label} (${c.key})`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {/* Flag words (RW). Definitions are never shown during practice. */}
          {q.section === "rw" && (
            <div className="mt-4">
              {!flagOpen ? (
                <button onClick={() => setFlagOpen(true)} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                  <Flag className="size-3.5" /> Flag unfamiliar word{r.flaggedWords.length ? ` (${r.flaggedWords.length})` : ""}
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <Input
                    autoFocus
                    value={flagInput}
                    onChange={(e) => setFlagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") addFlag();
                      if (e.key === "Escape") setFlagOpen(false);
                    }}
                    placeholder="Type the word…"
                    className="h-8 max-w-48"
                  />
                  <Button size="sm" variant="outline" onClick={addFlag}>
                    Add
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setFlagOpen(false)}>
                    Done
                  </Button>
                </div>
              )}
              {r.flaggedWords.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {r.flaggedWords.map((w) => (
                    <span key={w} className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs">
                      {w}
                      <button aria-label={`Remove ${w}`} onClick={() => setResp({ flaggedWords: r.flaggedWords.filter((x) => x !== w) })}>
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                  <span className="text-[11px] text-muted-foreground self-center">You can add these to your vocabulary after submitting.</span>
                </div>
              )}
            </div>
          )}

          {/* Learning mode: reveal (counts as a hint, reduces mastery evidence) */}
          {!examLike && (
            <div className="mt-6 rounded-lg border border-dashed border-border p-3">
              {r.revealed ? (
                <div className="space-y-2 text-sm">
                  <div className="text-xs font-medium text-muted-foreground">
                        Answer: <span className="text-foreground">{acceptedKeys(q).join(" or ") || "no key"}</span> · counted as a hint
                  </div>
                  {q.explanation && <MathText block text={q.explanation} />}
                </div>
              ) : (
                <button onClick={() => setResp({ revealed: true })} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                  <Lightbulb className="size-3.5" /> Reveal answer & explanation (counts as a hint; reduces mastery evidence)
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom bar */}
      <footer className="sticky bottom-0 z-20 flex h-16 items-center justify-between gap-2 border-t border-border bg-background px-3 md:px-5">
        <div className="hidden text-xs text-muted-foreground sm:block">
          <span className="tnum">{answeredCount}</span>/{total} answered
          {markedCount > 0 && <> · <span className="tnum text-warning">{markedCount}</span> marked</>}
        </div>
        <Button variant="secondary" onClick={() => setGridOpen(true)} className="gap-2" title="Question navigator (G)">
          <LayoutGrid /> Question {idx + 1} of {total}
        </Button>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => nav(-1)} disabled={idx === 0} aria-label="Previous question">
            <ChevronLeft /> Back
          </Button>
          {idx < total - 1 ? (
            <Button onClick={() => nav(1)} className="bg-brand text-white hover:bg-brand-hover">
              Next <ChevronRight />
            </Button>
          ) : (
            <Button onClick={() => setConfirmOpen(true)} className="bg-brand text-white hover:bg-brand-hover">
              Review & Submit
            </Button>
          )}
        </div>
      </footer>

      {/* Navigator */}
      <Dialog open={gridOpen} onOpenChange={setGridOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{session.title}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm border border-dashed border-foreground/40" /> Unanswered</span>
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm bg-brand" /> Answered</span>
            <span className="flex items-center gap-1"><Bookmark className="size-3 text-warning" /> For review</span>
          </div>
          <div className="grid grid-cols-8 gap-2 sm:grid-cols-10">
            {session.questionIds.map((x, i) => {
              const rr = session.responses[x];
              const answered = Boolean(rr?.answer?.trim());
              return (
                <button
                  key={x}
                  onClick={() => {
                    sampleTime.current?.();
                    patchSession((s) => goTo(s, i));
                    setGridOpen(false);
                  }}
                  className={cn(
                    "relative flex h-9 items-center justify-center rounded-md text-sm font-medium tnum outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    answered ? "bg-brand text-white" : "border border-dashed border-foreground/40",
                    i === idx && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                  )}
                  aria-label={`Question ${i + 1}${answered ? ", answered" : ""}${rr?.marked ? ", marked" : ""}`}
                >
                  {i + 1}
                  {rr?.marked && <Bookmark className="absolute -top-1.5 -right-1 size-3.5 fill-warning text-warning" />}
                </button>
              );
            })}
          </div>
          <div className="flex justify-end">
            <Button
              onClick={() => {
                setGridOpen(false);
                setConfirmOpen(true);
              }}
            >
              Go to submission
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Submit confirmation */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit this session?</AlertDialogTitle>
            <AlertDialogDescription>
              {answeredCount}/{total} answered
              {total - answeredCount > 0 && ` · ${total - answeredCount} unanswered will be recorded as skipped`}
              {markedCount > 0 && ` · ${markedCount} marked for review`}. You cannot change answers after submitting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction onClick={() => void doSubmit()}>Submit</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="sr-only" aria-live="polite">
        Keyboard: arrows navigate, A–D choose, E eliminate mode, M mark, 1–3 confidence, G navigator.
      </div>
    </div>
  );
}
