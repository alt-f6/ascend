import { emptyDB } from "@/lib/db";
import { buildDemoExam, DEMO_EXAM_ID } from "@/lib/exam-demo";
import { applyExamImport, previewExamImport } from "@/lib/exam-import";
import { runPosition } from "@/lib/exam-run";
import { acceptedKeys } from "@/lib/grading";
import { updateResponse } from "@/lib/session";
import type { DB, Question } from "@/lib/types";

export const T0 = new Date("2026-11-20T09:00:00Z");
export const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

export function examJson(mutate?: (pkg: ReturnType<typeof clone>) => void): string {
  const pkg = clone();
  mutate?.(pkg);
  return JSON.stringify(pkg);
}

type Pkg = { modules: { id: string; slot: string; questions: Record<string, unknown>[] }[] } & Record<string, unknown>;
function clone(): Pkg {
  return structuredClone(buildDemoExam()) as Pkg;
}

/** DB with the demo exam imported. `sample: false` makes its attempts count toward statistics. */
export function dbWithExam(opts: { sample?: boolean } = {}, base: DB = emptyDB()): DB {
  const p = previewExamImport(base, JSON.stringify(buildDemoExam()), { sample: opts.sample ?? false, now: T0 });
  if (!p.ok) throw new Error(p.errors.join("\n"));
  return applyExamImport(base, p);
}

export { DEMO_EXAM_ID };

export function rightAnswer(q: Question): string {
  return acceptedKeys(q)[0];
}

export function wrongAnswer(q: Question): string {
  if (q.type === "mcq") return (q.options ?? []).map((o) => o.id).find((id) => !acceptedKeys(q).includes(id))!;
  return rightAnswer(q) === "1" ? "2" : "1";
}

/**
 * Answer the active module of a run. `pattern(q, index, pretest)` returns true for a correct
 * answer, false for an incorrect one, or null to leave it blank.
 */
export function answerActive(db: DB, runId: string, pattern: (q: Question, i: number, pretest: boolean) => boolean | null, now: Date): DB {
  const run = db.examRuns[runId];
  const pos = runPosition(db, run);
  if (pos.kind !== "module" || !pos.session) throw new Error(`No active module (${pos.kind})`);
  const exam = db.adaptiveExams[run.examId];
  const slot = run.modules[pos.stage]!.slot;
  const pretest = new Set(exam.modules[slot]!.items.filter((i) => i.pretest).map((i) => i.questionId));
  let s = pos.session;
  s.questionIds.forEach((qid, i) => {
    const q = db.questions[qid];
    const ok = pattern(q, i, pretest.has(qid));
    if (ok === null) return;
    s = updateResponse(s, qid, { answer: ok ? rightAnswer(q) : wrongAnswer(q) }, now.getTime());
  });
  return { ...db, sessions: { ...db.sessions, [s.id]: s } };
}

export const all = (v: boolean) => () => v;
