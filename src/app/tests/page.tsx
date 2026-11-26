"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, CircleDashed, ClipboardCheck, Download, Play, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Chip, Empty, Page, PageHeader, Panel } from "@/components/bits";
import { flush, getDB, mutate, useDB } from "@/lib/store";
import { availableScopes, BREAK_MINUTES, EXAM_BLUEPRINT, MODULE_SLOTS, SCOPE_LABELS, sectionsFor, slotLabel } from "@/lib/exam";
import { findActiveRun, startExamRun } from "@/lib/exam-run";
import { applyExamImport, previewExamImport } from "@/lib/exam-import";
import { buildDemoExam } from "@/lib/exam-demo";
import { responseMatrixCsv, scoreRun } from "@/lib/exam-report";
import { SCORE_LABEL } from "@/lib/scoring";
import { downloadText } from "@/lib/actions";
import { markEnteringRun } from "@/components/exam-gate";
import { formatDate } from "@/lib/ids";
import type { AdaptiveExam, ExamRunMode, ExamScope } from "@/lib/types";

function StartDialog({ exam, onClose }: { exam: AdaptiveExam; onClose: () => void }) {
  const router = useRouter();
  const scopes = availableScopes(exam);
  const [scope, setScope] = useState<ExamScope>(scopes[0]);
  const [mode, setMode] = useState<ExamRunMode>("strict");
  const sections = sectionsFor(scope);
  const minutes = sections.reduce((n, s) => n + 2 * EXAM_BLUEPRINT[s].minutes, 0);
  const questions = sections.reduce((n, s) => n + 2 * EXAM_BLUEPRINT[s].questions, 0);

  const begin = async () => {
    let runId = "";
    try {
      mutate((d) => {
        const started = startExamRun(d, { examId: exam.id, scope, mode });
        runId = started.runId;
        markEnteringRun(runId);
        return started.db;
      });
    } catch (e) {
      toast.error((e as Error).message);
      return;
    }
    if (!runId) return;
    // Navigate in the same tick so the exam gate never flashes on this page.
    router.push(`/tests/run/${runId}`);
    if (await flush()) return;
    // A competing start from another tab won inside the write transaction: open that run.
    const current = getDB();
    const committed = current ? findActiveRun(current) : undefined;
    if (committed && committed.id !== runId) {
      toast.info("Another tab already started a practice test. Opening it.");
      router.replace(`/tests/run/${committed.id}`);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{exam.title}</DialogTitle>
          <DialogDescription>Multistage adaptive simulation. Module 2 of each section depends on your module 1 performance.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted-foreground">
            Sections
            <Select value={scope} onValueChange={(v) => setScope(v as ExamScope)}>
              <SelectTrigger className="mt-1 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{scopes.map((s) => <SelectItem key={s} value={s}>{SCOPE_LABELS[s]}</SelectItem>)}</SelectContent>
            </Select>
          </label>
          <label className="text-xs text-muted-foreground">
            Timing
            <Select value={mode} onValueChange={(v) => setMode(v as ExamRunMode)}>
              <SelectTrigger className="mt-1 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="strict">Strict exam timing</SelectItem>
                <SelectItem value="untimed">Untimed practice mode</SelectItem>
              </SelectContent>
            </Select>
          </label>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>
            {questions} questions{mode === "strict" ? `, ${minutes} minutes of testing` : ", no time limit"}
            {scope === "full" && (mode === "strict" ? `, plus a ${BREAK_MINUTES}-minute break between sections` : ", with an optional break between sections")}.
          </li>
          <li>Move freely within a module. Once a module is submitted you cannot return to it.</li>
          {mode === "strict" ? (
            <>
              <li>Module timers keep running if you leave or close the browser. Modules submit automatically when time expires.</li>
              <li>You may submit a module early (as in Bluebook practice tests). The scheduled break cannot be ended early.</li>
            </>
          ) : (
            <li>Untimed practice mode is clearly labelled in results and does not reflect test-day timing.</li>
          )}
          <li>Answers, explanations, difficulty and skill labels stay hidden until the test is finished. Other Ascend pages are locked meanwhile.</li>
          <li>The result is an estimated score from an unofficial simulation, not an official or validated SAT score.</li>
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={begin} className="bg-brand text-white hover:bg-brand-hover"><Play /> Begin test</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExamCard({ exam, onStart, blocked }: { exam: AdaptiveExam; onStart: () => void; blocked: boolean }) {
  const scopes = availableScopes(exam);
  const slots = MODULE_SLOTS.filter((s) => exam.sections.includes(s.startsWith("rw") ? "rw" : "math"));
  const questions = Object.values(exam.modules).reduce((n, m) => n + (m?.items.length ?? 0), 0);
  return (
    <Panel
      title={<span className="flex flex-wrap items-center gap-2">{exam.title}{exam.sourceType === "sample" ? <Chip>Demo · excluded from statistics</Chip> : exam.sourceType !== "official" && <Chip tone="warning">Unofficial</Chip>}</span>}
      action={
        <Button size="sm" disabled={!scopes.length || blocked} onClick={onStart} title={blocked ? "Another practice test is in progress" : undefined}>
          <Play /> Start
        </Button>
      }
    >
      <div className="text-xs text-muted-foreground">
        {exam.sourceName} · {questions} questions authored · imported {formatDate(exam.createdAt)}
        {exam.description && <div className="mt-1">{exam.description}</div>}
      </div>
      <div className="mt-3 grid gap-1.5 sm:grid-cols-3">
        {slots.map((slot) => {
          const m = exam.modules[slot];
          return (
            <div key={slot} className="flex items-center gap-1.5 text-xs">
              {m ? <CheckCircle2 className="size-3.5 text-success" /> : <CircleDashed className="size-3.5 text-muted-foreground" />}
              <span className={m ? "" : "text-muted-foreground"}>{slotLabel(slot)}</span>
            </div>
          );
        })}
      </div>
      {!scopes.length && (
        <p className="mt-3 text-xs text-warning">Incomplete — import the missing modules before this test can be started.</p>
      )}
    </Panel>
  );
}

export default function PracticeTests() {
  const db = useDB()!;
  const [starting, setStarting] = useState<AdaptiveExam | null>(null);
  const exams = Object.values(db.adaptiveExams).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const active = findActiveRun(db);
  const runs = Object.values(db.examRuns)
    .filter((r) => r.status === "completed")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .map((run) => ({ run, score: scoreRun(db, run), sample: db.adaptiveExams[run.examId]?.sourceType === "sample" }));

  const loadDemo = async () => {
    const p = previewExamImport(getDB()!, JSON.stringify(buildDemoExam()), { sample: true });
    if (!p.ok) {
      toast.info(p.existing ? "The demo test is already imported." : p.errors[0]);
      return;
    }
    if (!mutate((d) => applyExamImport(d, p)) || !(await flush())) return;
    toast.success("Demo practice test imported. Its results are excluded from statistics.");
  };

  return (
    <Page wide>
      <PageHeader
        title="Practice Tests"
        description="Full-length multistage adaptive Digital SAT simulations with estimated, unofficial scores."
        actions={
          <>
            <Button size="sm" variant="outline" asChild>
              <Link href="/import?tab=exam"><Upload /> Import test</Link>
            </Button>
            {!db.adaptiveExams["ascend-demo-adaptive-001"] && (
              <Button size="sm" variant="ghost" onClick={loadDemo}><Sparkles /> Load demo test</Button>
            )}
          </>
        }
      />

      {exams.length === 0 ? (
        <Empty
          icon={ClipboardCheck}
          title="No adaptive practice tests yet"
          description="Generate an original test with the prompts on the Import page (whole test or one module at a time), or load the template-generated demo to try the simulator."
          action={
            <div className="flex gap-2">
              <Button size="sm" asChild><Link href="/import?tab=exam">Import a test</Link></Button>
              <Button size="sm" variant="outline" onClick={loadDemo}><Sparkles /> Load demo test</Button>
            </div>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {exams.map((e) => <ExamCard key={e.id} exam={e} blocked={Boolean(active)} onStart={() => setStarting(e)} />)}
        </div>
      )}

      <Panel className="mt-6" title="Completed tests" bodyClassName="p-0" action={runs.length > 0 && (
        <Button size="xs" variant="ghost" onClick={() => downloadText("ascend-adaptive-responses.csv", responseMatrixCsv(db), "text/csv")} title="Item-level responses for future calibration work">
          <Download /> Response data (CSV)
        </Button>
      )}>
        {runs.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">Completed tests appear here with their estimated scores.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Completed</th>
                  <th className="px-2 py-2 font-medium">Test</th>
                  <th className="px-2 py-2 font-medium">Estimated total</th>
                  <th className="px-2 py-2 font-medium">R&W</th>
                  <th className="px-2 py-2 font-medium">Math</th>
                  <th className="px-2 py-2 font-medium">Conditions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {runs.map(({ run, score, sample }) => (
                  <tr key={run.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2 whitespace-nowrap"><Link href={`/tests/results/${run.id}`} className="hover:underline">{formatDate(run.completedAt!)}</Link></td>
                    <td className="px-2">
                      <Link href={`/tests/results/${run.id}`} className="hover:underline">{run.title}</Link>
                      <span className="ml-2 text-xs text-muted-foreground">{SCOPE_LABELS[run.scope]}</span>
                    </td>
                    <td className="tnum px-2 font-semibold">{score?.total?.scaled ?? "—"}</td>
                    <td className="tnum px-2">{score?.sections.rw?.status === "estimated" ? score.sections.rw.scaled : "—"}</td>
                    <td className="tnum px-2">{score?.sections.math?.status === "estimated" ? score.sections.math.scaled : "—"}</td>
                    <td className="px-2 text-xs text-muted-foreground">
                      {run.abandonedAt ? "Ended early" : run.mode === "strict" ? "Strict timing" : "Untimed practice"}
                      {sample && " · demo"}
                      {run.irregularities.some((i) => i.kind !== "auto_submitted") && " · timing irregularities"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className="mt-4 text-xs text-muted-foreground">
        {SCORE_LABEL}: estimates from an item response theory model with estimated (not College Board) item parameters. Each results page explains how its estimate was computed.
      </p>

      {starting && <StartDialog exam={starting} onClose={() => setStarting(null)} />}
    </Page>
  );
}
