"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, Calculator, ChevronLeft, ChevronRight, Eye, EyeOff, LogOut, Moon, Sigma, Sun, TextSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MathText } from "@/components/math-text";
import { OptionRow, SprInput, Stimulus, type OptionState } from "@/components/question-view";
import { Chip } from "@/components/bits";
import { markEnteringRun } from "@/components/exam-gate";
import { cn } from "@/lib/utils";
import { flush, getDB, mutate, useDB, useSaveError } from "@/lib/store";
import { goTo, isTimeUp, remainingMs, tick, updateResponse } from "@/lib/session";
import { beginNextModule, endBreak, expiryObservedWhilePresent, runPosition, submitExamModule } from "@/lib/exam-run";
import { EXAM_BLUEPRINT, STAGE_INFO } from "@/lib/exam";
import { formatClock } from "@/lib/ids";
import type { ExamRun, ExamStage, QuestionResponse, Session } from "@/lib/types";

const LOW_TIME_MS = 5 * 60_000;
const DESMOS_URL = "https://www.desmos.com/testing/collegeboard/graphing";

function isTypingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

function sectionHeading(run: ExamRun, stage: ExamStage): string {
  const { section, stage: n } = STAGE_INFO[stage];
  const number = run.scope === "full" && section === "math" ? 2 : 1;
  return `Section ${number}, Module ${n}: ${section === "rw" ? "Reading and Writing" : "Math"}`;
}

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export default function TestPlayer() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB()!;
  const run = db.examRuns[id];
  const pos = run ? runPosition(db, run) : null;
  const complete = pos?.kind === "complete";

  // Arrived: the start-navigation exemption no longer applies.
  useEffect(() => markEnteringRun(null), []);

  // Re-runs when a failed save is retried successfully (saveError clears), so the student is
  // never left on "Finishing" once completion is durable.
  const saveError = useSaveError();
  useEffect(() => {
    if (complete && !saveError) void flush().then((ok) => ok && router.replace(`/tests/results/${id}`));
  }, [complete, saveError, id, router]);

  if (!run || !pos) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">This practice test does not exist.</p>
        <Button asChild variant="outline"><Link href="/tests">Practice Tests</Link></Button>
      </div>
    );
  }
  if (pos.kind === "complete") {
    return (
      <Centered>
        {saveError ? "Your test is finished but not saved yet. Use Retry save above." : "Finishing your test…"}
        {!saveError && <Button asChild variant="outline" size="sm"><Link href={`/tests/results/${id}`}>View results</Link></Button>}
      </Centered>
    );
  }
  if (pos.kind === "break") return <BreakScreen run={run} />;
  if (!pos.session) return <ReadyScreen run={run} stage={pos.stage} />;
  return <ModuleView key={pos.session.id} run={run} stage={pos.stage} session={pos.session} />;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center text-sm text-muted-foreground">{children}</div>;
}

/** Shown after the break or after time away: the student starts the next module's clock. */
function ReadyScreen({ run, stage }: { run: ExamRun; stage: ExamStage }) {
  const afterBreak = run.steps[run.steps.indexOf(stage) - 1] === "break";
  const { section } = STAGE_INFO[stage];
  return (
    <Centered>
      <div className="max-w-md space-y-2">
        <h1 className="text-lg font-semibold text-foreground">{sectionHeading(run, stage)}</h1>
        <p>
          {afterBreak ? "Your break is over." : "The previous module has ended."} This module has {EXAM_BLUEPRINT[section].questions} questions
          {run.mode === "strict" ? ` and ${EXAM_BLUEPRINT[section].minutes} minutes. The timer starts when you continue.` : " and no time limit."}
        </p>
      </div>
      <Button
        className="bg-brand text-white hover:bg-brand-hover"
        onClick={() => {
          mutate((d) => (afterBreak ? endBreak(d, run.id) : beginNextModule(d, run.id)));
          void flush();
        }}
      >
        Resume Testing
      </Button>
    </Centered>
  );
}

function BreakScreen({ run }: { run: ExamRun }) {
  const now = useNow();
  const deadline = run.break?.deadlineAt ?? null;
  const left = deadline === null ? null : Math.max(0, deadline - now);
  const canResume = left === null || left === 0;
  return (
    <Centered>
      <div className="max-w-md space-y-3">
        <div className="text-xs uppercase tracking-wider">Scheduled break</div>
        {left !== null ? (
          <div className="tnum text-5xl font-semibold text-foreground">{formatClock(left)}</div>
        ) : (
          <div className="text-base text-foreground">Take a break if you like. There is no time limit in untimed practice mode.</div>
        )}
        <p>
          The Reading and Writing section is submitted and cannot be reopened. Math begins after the break.
          {run.mode === "strict" && " As on test day, the break cannot be ended early. When it ends, select Resume Testing to start Math."}
        </p>
      </div>
      <Button
        disabled={!canResume}
        className="bg-brand text-white hover:bg-brand-hover"
        onClick={() => {
          mutate((d) => endBreak(d, run.id));
          void flush();
        }}
      >
        Resume Testing
      </Button>
    </Centered>
  );
}

const REFERENCE: { label: string; tex: string }[] = [
  { label: "Circle", tex: "A = \\pi r^2,\\quad C = 2\\pi r" },
  { label: "Rectangle", tex: "A = \\ell w" },
  { label: "Triangle", tex: "A = \\tfrac{1}{2}bh" },
  { label: "Pythagorean theorem", tex: "c^2 = a^2 + b^2" },
  { label: "Special right triangles", tex: "30^\\circ\\text{-}60^\\circ\\text{-}90^\\circ:\\ x,\\ x\\sqrt{3},\\ 2x \\qquad 45^\\circ\\text{-}45^\\circ\\text{-}90^\\circ:\\ s,\\ s,\\ s\\sqrt{2}" },
  { label: "Rectangular prism", tex: "V = \\ell wh" },
  { label: "Cylinder", tex: "V = \\pi r^2 h" },
  { label: "Sphere", tex: "V = \\tfrac{4}{3}\\pi r^3" },
  { label: "Cone", tex: "V = \\tfrac{1}{3}\\pi r^2 h" },
  { label: "Pyramid", tex: "V = \\tfrac{1}{3}\\ell wh" },
];

function QuestionGrid({ session, current, onPick }: { session: Session; current: number; onPick: (i: number) => void }) {
  return (
    <div className="grid grid-cols-7 gap-2 sm:grid-cols-10">
      {session.questionIds.map((x, i) => {
        const rr = session.responses[x];
        const done = Boolean(rr?.answer?.trim());
        return (
          <button
            key={x}
            onClick={() => onPick(i)}
            className={cn(
              "relative flex h-9 items-center justify-center rounded-md text-sm font-medium tnum outline-none focus-visible:ring-2 focus-visible:ring-ring",
              done ? "bg-brand text-white" : "border border-dashed border-foreground/40",
              i === current && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
            )}
            aria-label={`Question ${i + 1}${done ? ", answered" : ", unanswered"}${rr?.marked ? ", marked for review" : ""}`}
          >
            {i + 1}
            {rr?.marked && <Bookmark className="absolute -top-1.5 -right-1 size-3.5 fill-warning text-warning" />}
          </button>
        );
      })}
    </div>
  );
}

function ModuleView({ run, stage, session }: { run: ExamRun; stage: ExamStage; session: Session }) {
  const router = useRouter();
  const db = useDB()!;
  const now = useNow();
  const { section } = STAGE_INFO[stage];
  const [reviewing, setReviewing] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [tool, setTool] = useState<null | "calculator" | "reference" | "directions">(null);
  const [eliminateMode, setEliminateMode] = useState(false);
  const [hideTimer, setHideTimer] = useState(false);
  const submittingRef = useRef(false);
  const sampleTime = useRef<(() => void) | null>(null);
  const sid = session.id;

  const patchSession = useCallback(
    (fn: (s: Session) => Session) =>
      mutate((d) => {
        const s = d.sessions[sid];
        if (!s) return d;
        const n = fn(s);
        return n === s ? d : { ...d, sessions: { ...d.sessions, [sid]: n } };
      }),
    [sid],
  );

  const submit = useCallback(
    async (auto = false, beginNext = true) => {
      if (submittingRef.current) return;
      sampleTime.current?.();
      submittingRef.current = true;
      mutate((d) => submitExamModule(d, run.id, { stage, auto, beginNext }));
      if (!(await flush())) submittingRef.current = false;
    },
    [run.id, stage],
  );

  useEffect(() => {
    const isPresent = () => document.visibilityState === "visible" && document.hasFocus();
    let last = performance.now();
    let active = isPresent();
    const sample = () => {
      const t = performance.now();
      const delta = t - last;
      last = t;
      if (active) patchSession((s) => tick(s, delta));
    };
    const check = (continuous: boolean) => {
      const gap = performance.now() - last;
      sample();
      const s = getDB()?.sessions[sid];
      const now = Date.now();
      if (s && s.deadlineAt !== null && isTimeUp(s, now)) {
        // A missed deadline can first be observed after the document becomes visible again.
        const beginNext = expiryObservedWhilePresent(s.deadlineAt, now, continuous && active && isPresent(), gap);
        void submit(true, beginNext);
      }
    };
    const onPresenceChange = () => {
      check(false);
      active = isPresent();
    };
    const suspend = () => {
      check(false);
      active = false;
    };
    sampleTime.current = sample;
    const interval = setInterval(() => check(true), 1000);
    window.addEventListener("focus", onPresenceChange);
    window.addEventListener("blur", onPresenceChange);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", onPresenceChange);
    document.addEventListener("visibilitychange", onPresenceChange);
    document.addEventListener("freeze", suspend);
    document.addEventListener("resume", onPresenceChange);
    check(false);
    return () => {
      sampleTime.current = null;
      clearInterval(interval);
      window.removeEventListener("focus", onPresenceChange);
      window.removeEventListener("blur", onPresenceChange);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", onPresenceChange);
      document.removeEventListener("visibilitychange", onPresenceChange);
      document.removeEventListener("freeze", suspend);
      document.removeEventListener("resume", onPresenceChange);
    };
  }, [sid, patchSession, submit]);

  const idx = session.currentIndex;
  const qid = session.questionIds[idx];
  const q = db.questions[qid];
  const r: QuestionResponse | undefined = session.responses[qid];

  const setResp = useCallback((patch: Partial<QuestionResponse>) => patchSession((s) => updateResponse(s, qid, patch)), [qid, patchSession]);
  const nav = useCallback((to: number) => {
    sampleTime.current?.();
    patchSession((s) => goTo(s, to));
    setReviewing(false);
  }, [patchSession]);
  const select = useCallback((optId: string) => {
    if (!r) return;
    setResp({ answer: r.answer === optId ? null : optId, eliminated: r.eliminated.filter((x) => x !== optId) });
  }, [r, setResp]);
  const toggleEliminate = useCallback((optId: string) => {
    if (!r) return;
    const eliminated = r.eliminated.includes(optId) ? r.eliminated.filter((x) => x !== optId) : [...r.eliminated, optId];
    setResp({ eliminated, ...(r.answer === optId ? { answer: null } : {}) });
  }, [r, setResp]);

  const total = session.questionIds.length;
  const next = useCallback(() => (idx < total - 1 ? nav(idx + 1) : setReviewing(true)), [idx, total, nav]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!q || !r || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (confirmOpen || navOpen || exitOpen || tool || reviewing) return;
      const k = e.key;
      if (k === "ArrowRight") next();
      else if (k === "ArrowLeft" && idx > 0) nav(idx - 1);
      else if (k.toLowerCase() === "m") setResp({ marked: !r.marked });
      else if (k.toLowerCase() === "e" && q.type === "mcq") setEliminateMode((v) => !v);
      else if (q.type === "mcq" && /^[a-d]$/i.test(k)) {
        const opt = q.options?.find((o) => o.id === k.toUpperCase());
        if (opt) (eliminateMode ? toggleEliminate : select)(opt.id);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, r, idx, next, nav, setResp, select, toggleEliminate, eliminateMode, confirmOpen, navOpen, exitOpen, tool, reviewing]);

  if (!q || !r) {
    return (
      <Centered>
        A question in this module is missing from the database.
        <Button onClick={() => void submit()}>Submit what is available</Button>
      </Centered>
    );
  }

  const remaining = remainingMs(session, now);
  const low = remaining !== null && remaining <= LOW_TIME_MS;
  const answered = session.questionIds.filter((x) => session.responses[x]?.answer?.trim()).length;
  const marked = session.questionIds.filter((x) => session.responses[x]?.marked).length;
  const hasStimulus = Boolean(q.passage || q.secondaryPassage || q.table || q.graph);
  const lastModule = run.steps[run.steps.length - 1] === stage;
  const theme = db.settings.practiceTheme;

  const optState = (oid: string): OptionState => (r.eliminated.includes(oid) ? "eliminated" : r.answer === oid ? "selected" : "default");

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-20 grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-border bg-background px-3 md:px-5">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{sectionHeading(run, stage)}</div>
          <button onClick={() => setTool("directions")} className="text-[11px] text-muted-foreground hover:text-foreground">
            Directions{run.mode === "untimed" ? " · Untimed practice mode" : ""}
          </button>
        </div>
        <div className="flex flex-col items-center">
          {remaining !== null ? (
            <>
              <div className={cn("tnum text-lg font-semibold", low && "text-error", hideTimer && !low && "invisible")} aria-live="off">
                {formatClock(remaining)}
              </div>
              <button
                className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                disabled={low}
                title={low ? "The timer stays visible during the last five minutes" : undefined}
                onClick={() => setHideTimer((v) => !v)}
              >
                {hideTimer && !low ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
                {hideTimer && !low ? "Show" : "Hide"}
              </button>
            </>
          ) : (
            <Chip>Untimed</Chip>
          )}
        </div>
        <div className="flex items-center justify-end gap-1">
          {section === "math" && (
            <>
              <Button variant="ghost" size="sm" onClick={() => setTool("calculator")} title="Calculator"><Calculator /> <span className="hidden md:inline">Calculator</span></Button>
              <Button variant="ghost" size="sm" onClick={() => setTool("reference")} title="Reference sheet"><Sigma /> <span className="hidden md:inline">Reference</span></Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Toggle test theme"
            onClick={() => mutate((d) => ({ ...d, settings: { ...d.settings, practiceTheme: d.settings.practiceTheme === "dark" ? "light" : "dark" } }))}
          >
            {theme === "dark" ? <Sun /> : <Moon />}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Leave test" title="Leave test" onClick={() => setExitOpen(true)}><LogOut /></Button>
        </div>
      </header>

      {reviewing ? (
        <div className="mx-auto w-full max-w-2xl flex-1 p-6 md:p-10">
          <h1 className="text-center text-xl font-semibold">Check Your Work</h1>
          <p className="mt-2 text-center text-sm text-muted-foreground">
            Select any question to review it. In this simulation you may submit before time runs out, as in Bluebook practice tests; on test day a module ends only when its time expires.
          </p>
          <div className="mt-6 rounded-lg border border-border p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{sectionHeading(run, stage)}</span>
              <span>
                <span className="tnum">{answered}</span>/{total} answered{marked > 0 && <> · <span className="tnum text-warning">{marked}</span> for review</>}
              </span>
            </div>
            <QuestionGrid session={session} current={reviewing ? -1 : idx} onPick={nav} />
          </div>
        </div>
      ) : (
        <div className={cn("flex-1", hasStimulus ? "grid md:grid-cols-2" : "")}>
          {hasStimulus && (
            <div className="border-b border-border p-5 md:max-h-[calc(100vh-7.5rem)] md:overflow-y-auto md:border-r md:border-b-0 md:p-8">
              <Stimulus q={q} className="mx-auto max-w-2xl" />
            </div>
          )}
          <div className={cn("p-5 md:p-8", hasStimulus ? "md:max-h-[calc(100vh-7.5rem)] md:overflow-y-auto" : "mx-auto w-full max-w-3xl")}>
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
              {q.type === "mcq" && (
                <button
                  onClick={() => setEliminateMode((v) => !v)}
                  aria-pressed={eliminateMode}
                  title="Option eliminator (E)"
                  className={cn("rounded border px-1.5 py-0.5 text-xs font-semibold", eliminateMode ? "border-brand bg-brand/15 text-brand" : "border-border text-muted-foreground hover:text-foreground")}
                >
                  <span className="line-through">ABC</span>
                </button>
              )}
            </div>
            <MathText block text={q.prompt} className={cn("text-[15px] leading-relaxed", q.section === "rw" && "passage text-base")} />
            <div className="mt-5">
              {q.type === "mcq" ? (
                <div className="flex flex-col gap-2.5" role="group" aria-label="Answer choices">
                  {(q.options ?? []).map((o) => (
                    <OptionRow key={o.id} id={o.id} text={o.text} state={optState(o.id)} eliminateMode={eliminateMode} onSelect={() => select(o.id)} onEliminate={() => toggleEliminate(o.id)} />
                  ))}
                </div>
              ) : (
                <SprInput value={r.answer ?? ""} onChange={(answer) => setResp({ answer })} gradingTolerance={q.gradingTolerance} />
              )}
            </div>
          </div>
        </div>
      )}

      <footer className="sticky bottom-0 z-20 flex h-16 items-center justify-between gap-2 border-t border-border bg-background px-3 md:px-5">
        <div className="hidden min-w-0 truncate text-xs text-muted-foreground sm:block">{run.title}</div>
        <Button variant="secondary" onClick={() => setNavOpen(true)} className="gap-2">
          {reviewing ? "Review page" : `Question ${idx + 1} of ${total}`} <TextSearch />
        </Button>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => (reviewing ? setReviewing(false) : nav(idx - 1))} disabled={!reviewing && idx === 0}>
            <ChevronLeft /> Back
          </Button>
          {reviewing ? (
            <Button onClick={() => setConfirmOpen(true)} className="bg-brand text-white hover:bg-brand-hover">
              {lastModule ? "Submit test" : "Submit module"}
            </Button>
          ) : (
            <Button onClick={next} className="bg-brand text-white hover:bg-brand-hover">Next <ChevronRight /></Button>
          )}
        </div>
      </footer>

      <Dialog open={navOpen} onOpenChange={setNavOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{sectionHeading(run, stage)}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm border border-dashed border-foreground/40" /> Unanswered</span>
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm bg-brand" /> Answered</span>
            <span className="flex items-center gap-1"><Bookmark className="size-3 text-warning" /> For review</span>
          </div>
          <QuestionGrid session={session} current={reviewing ? -1 : idx} onPick={(i) => { nav(i); setNavOpen(false); }} />
          <div className="flex justify-end">
            <Button onClick={() => { setNavOpen(false); setReviewing(true); }}>Go to Review Page</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{lastModule ? "Submit and finish the test?" : "Submit this module?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {answered}/{total} answered{total - answered > 0 && ` · ${total - answered} unanswered`}{marked > 0 && ` · ${marked} marked for review`}.
              {remaining !== null && ` ${formatClock(remaining)} remain.`} You will not be able to return to this module.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep working</AlertDialogCancel>
            <AlertDialogAction onClick={() => void submit()}>Submit</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={exitOpen} onOpenChange={setExitOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave the test?</AlertDialogTitle>
            <AlertDialogDescription>
              Your answers are saved and you can return to this module.
              {run.mode === "strict" ? " The timer keeps running while you are away, and the module is submitted automatically when time expires." : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay</AlertDialogCancel>
            <AlertDialogAction onClick={async () => { sampleTime.current?.(); if (await flush()) router.push("/tests"); }}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={tool !== null} onOpenChange={(o) => !o && setTool(null)}>
        <DialogContent className="sm:max-w-lg">
          {tool === "calculator" && (
            <>
              <DialogHeader>
                <DialogTitle>Calculator</DialogTitle>
                <DialogDescription>
                  Bluebook embeds a Desmos graphing calculator configured for College Board tests. Ascend has no licensed way to embed it: the Desmos API needs a key and, for production apps, a paid agreement.
                </DialogDescription>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">
                As a fallback, open Desmos&apos;s public College Board calculator page in a separate window, or use your own approved handheld calculator (allowed on the whole Math section). The separate window is not equivalent to the embedded Bluebook calculator.
              </p>
              <div className="flex justify-end">
                <Button onClick={() => window.open(DESMOS_URL, "ascend-desmos", "popup=yes,width=520,height=760,noopener")}>
                  <Calculator /> Open Desmos in a new window
                </Button>
              </div>
            </>
          )}
          {tool === "reference" && (
            <>
              <DialogHeader>
                <DialogTitle>Reference</DialogTitle>
                <DialogDescription>Formulas available on the Digital SAT Math reference sheet.</DialogDescription>
              </DialogHeader>
              <div className="space-y-2 text-sm">
                {REFERENCE.map((f) => (
                  <div key={f.label} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-1.5 last:border-0">
                    <span className="text-muted-foreground">{f.label}</span>
                    <MathText text={`$${f.tex}$`} />
                  </div>
                ))}
                <p className="pt-1 text-xs text-muted-foreground">
                  A circle has 360 degrees of arc, or 2π radians. The angles of a triangle sum to 180 degrees.
                </p>
              </div>
            </>
          )}
          {tool === "directions" && (
            <>
              <DialogHeader>
                <DialogTitle>Directions</DialogTitle>
              </DialogHeader>
              {section === "rw" ? (
                <p className="text-sm text-muted-foreground">
                  Each question has a short passage (sometimes two, or a table or graph) and four answer choices. Read carefully and choose the single best answer. Every question can be answered from the passage.
                </p>
              ) : (
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p>Questions are multiple choice or student-produced response. A calculator and the reference sheet are available for every question.</p>
                  <p>Student-produced responses: enter one answer even if several are correct. Positive answers fit in 5 characters and negative answers in 6 (including the minus sign). Fractions and decimals are both accepted; if a decimal does not fit, truncate or round it to fill the space. Mixed numbers and symbols such as $ or % are not accepted.</p>
                </div>
              )}
              <p className="text-xs text-muted-foreground">Keyboard: ← → navigate · A–D choose · E option eliminator · M mark for review.</p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
