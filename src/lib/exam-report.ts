import { EXAM_BLUEPRINT, resolveItem, SCOPE_LABELS, sectionsFor, SLOT_INFO, STAGE_INFO, stageLabel } from "./exam";
import { runSessions } from "./exam-run";
import { formatDuration, localDate } from "./ids";
import { scoreSection, SCORE_LABEL, totalScore, type SectionScore, type TotalScore } from "./scoring";
import { attemptCorrectness, attemptId, examElapsedMs } from "./session";
import { domainLabel, SECTION_NAMES, skillLabel, type SectionId } from "./taxonomy";
import { buildTutorReport } from "./tutor";
import type { Attempt, DB, Difficulty, ExamRun, ExamStage, ModuleSlotId, Question, QuestionResponse } from "./types";

export interface RunRow {
  stage: ExamStage;
  slot: ModuleSlotId;
  sessionId: string;
  /** 1-based position within the module. */
  number: number;
  q: Question;
  a: Attempt | undefined;
  r: QuestionResponse | undefined;
  pretest: boolean;
}

/** Every administered question in order, with its attempt. Pretest designation comes from the package. */
export function runRows(db: DB, run: ExamRun): RunRow[] {
  const exam = db.adaptiveExams[run.examId];
  return runSessions(db, run).flatMap(({ stage, session }) => {
    const slot = run.modules[stage]!.slot;
    const items = new Map(exam?.modules[slot]?.items.map((i) => [i.questionId, i]) ?? []);
    return session.questionIds.flatMap((qid, i) => {
      const q = db.questions[qid];
      if (!q) return [];
      return [{ stage, slot, sessionId: session.id, number: i + 1, q, a: db.attempts[attemptId(session.id, qid)], r: session.responses[qid], pretest: Boolean(items.get(qid)?.pretest) }];
    });
  });
}

export interface RunScore {
  label: typeof SCORE_LABEL;
  sections: Partial<Record<SectionId, SectionScore>>;
  total: TotalScore | null;
}

/**
 * Estimated scores for a completed run. Uses current grades (answer-key corrections and
 * manual regrades apply; invalidated questions drop out) on the route that was actually
 * administered. `original` reproduces the estimate as it stood at completion: original grades,
 * and only invalidations that existed before the run ended.
 */
export function scoreRun(db: DB, run: ExamRun, opts: { original?: boolean } = {}): RunScore | null {
  if (run.status !== "completed" || run.abandonedAt) return null;
  const exam = db.adaptiveExams[run.examId];
  if (!exam) return null;
  const snapshot = opts.original ? run.completionInputs : undefined;
  if (opts.original && !snapshot) return null;
  // The original estimate uses the grades and exclusions captured at completion; later
  // invalidations and restorations (which delete invalidation metadata) cannot change it.
  const strip = (q: Question): Question => {
    if (!q.invalidated) return q;
    const { invalidated: _drop, ...rest } = q;
    void _drop;
    return rest;
  };
  const questions = snapshot ? Object.fromEntries(Object.entries(db.questions).map(([id, q]) => [id, strip(q)])) : db.questions;
  const excluded = snapshot ? new Set(snapshot.excluded) : undefined;
  const grades: Record<string, boolean | null> = snapshot ? snapshot.grades : {};
  if (!snapshot) for (const row of runRows(db, run)) if (row.a) grades[row.q.id] = attemptCorrectness(row.a);
  const sections: RunScore["sections"] = {};
  for (const section of sectionsFor(run.scope)) {
    const route = run.routing[section];
    if (!route) return null;
    sections[section] = scoreSection({ exam, section, branch: route.branch, questions, grades, excluded, configVersion: run.scoringVersion });
  }
  // A total needs a usable estimate in both sections.
  const total = sections.rw?.status === "estimated" && sections.math?.status === "estimated" ? totalScore(sections.rw, sections.math) : null;
  return { label: SCORE_LABEL, sections, total };
}

export interface Tally {
  n: number;
  correct: number;
}

function add(map: Record<string, Tally>, key: string, ok: boolean) {
  map[key] ??= { n: 0, correct: 0 };
  map[key].n++;
  if (ok) map[key].correct++;
}

export interface ModuleResult {
  stage: ExamStage;
  slot: ModuleSlotId;
  label: string;
  branch: "standard" | "lower" | "higher";
  scored: Tally;
  pretest: Tally;
  answered: number;
  total: number;
  marked: number;
  activeMs: number;
  elapsedMs: number | null;
  limitMs: number;
  autoSubmitted: boolean;
}

export interface RunDiagnostics {
  rows: RunRow[];
  scored: Tally;
  pretest: Tally;
  invalidated: number;
  modules: ModuleResult[];
  byDomain: Record<string, Tally>;
  bySkill: Record<string, Tally>;
  byDifficulty: Record<Difficulty, Tally>;
  slowest: RunRow[];
  /** Skills with the lowest accuracy among scored questions (n ≥ 2). */
  weakSkills: { skillId: string; tally: Tally }[];
}

/**
 * Breakdowns over scored (operational, valid) questions. Pretest questions are reported
 * separately: they never count toward the estimate.
 */
export function runDiagnostics(db: DB, run: ExamRun): RunDiagnostics {
  const rows = runRows(db, run);
  const attempted = rows.filter((r) => r.a !== undefined);
  const scored: Tally = { n: 0, correct: 0 };
  const pretest: Tally = { n: 0, correct: 0 };
  const byDomain: Record<string, Tally> = {};
  const bySkill: Record<string, Tally> = {};
  const byDifficulty: Record<Difficulty, Tally> = { easy: { n: 0, correct: 0 }, medium: { n: 0, correct: 0 }, hard: { n: 0, correct: 0 } };
  let invalidated = 0;
  for (const row of attempted) {
    if (row.q.invalidated) {
      invalidated++;
      continue;
    }
    const ok = row.a ? attemptCorrectness(row.a) === true : false;
    if (row.pretest) {
      pretest.n++;
      if (ok) pretest.correct++;
      continue;
    }
    scored.n++;
    if (ok) scored.correct++;
    add(byDomain, row.q.domainId, ok);
    add(bySkill, row.q.skillId, ok);
    byDifficulty[row.q.difficulty].n++;
    if (ok) byDifficulty[row.q.difficulty].correct++;
  }
  const modules: ModuleResult[] = runSessions(db, run).map(({ stage, session }) => {
    const slot = run.modules[stage]!.slot;
    const mine = attempted.filter((r) => r.stage === stage && !r.q.invalidated);
    const tally = (pre: boolean): Tally => {
      const xs = mine.filter((r) => r.pretest === pre);
      return { n: xs.length, correct: xs.filter((r) => r.a && attemptCorrectness(r.a) === true).length };
    };
    return {
      stage, slot, label: stageLabel(stage), branch: SLOT_INFO[slot].branch,
      scored: tally(false), pretest: tally(true),
      answered: session.questionIds.filter((qid) => session.responses[qid]?.answer?.trim()).length,
      total: session.questionIds.length,
      marked: session.questionIds.filter((qid) => session.responses[qid]?.marked).length,
      activeMs: session.elapsedMs,
      elapsedMs: examElapsedMs(session),
      limitMs: EXAM_BLUEPRINT[STAGE_INFO[stage].section].minutes * 60_000,
      autoSubmitted: Boolean(session.autoSubmitted),
    };
  });
  const slowest = attempted.filter((r) => !r.q.invalidated).sort((a, b) => (b.a?.timeMs ?? 0) - (a.a?.timeMs ?? 0)).slice(0, 5);
  const weakSkills = Object.entries(bySkill)
    .filter(([, t]) => t.n >= 2 && t.correct / t.n < 0.75)
    .sort((a, b) => a[1].correct / a[1].n - b[1].correct / b[1].n || b[1].n - a[1].n)
    .slice(0, 5)
    .map(([skillId, tally]) => ({ skillId, tally }));
  return { rows, scored, pretest, invalidated, modules, byDomain, bySkill, byDifficulty, slowest, weakSkills };
}

/** Self-contained report for an AI tutor: run summary, route, estimate, then every module. */
export function buildExamRunReport(db: DB, runId: string): string {
  const run = db.examRuns[runId];
  if (!run || run.status !== "completed") return "";
  const L: string[] = [];
  const score = scoreRun(db, run);
  L.push(`# Ascend adaptive practice test report — ${run.title}`);
  L.push(`Exam run ID: ${run.id} · ${SCOPE_LABELS[run.scope]} · ${run.mode === "strict" ? "strict timing" : "untimed practice mode"}`);
  L.push(`Started ${run.createdAt} · Completed ${run.completedAt ?? "—"}${run.abandonedAt ? " (ended early; no score)" : ""}`);
  if (score) {
    L.push(`${SCORE_LABEL}. This is not an official or validated SAT score.`);
    for (const s of Object.values(score.sections))
      L.push(s!.status === "estimated"
        ? `- ${SECTION_NAMES[s!.section]}: ${s!.scaled} (range ${s!.range[0]}–${s!.range[1]}), ${s!.operationalCorrect}/${s!.operationalTotal} scored questions correct, module 2 route: ${s!.branch} difficulty`
        : `- ${SECTION_NAMES[s!.section]}: no estimate (${s!.reason}) Module 2 route: ${s!.branch} difficulty`);
    if (score.total) L.push(`- Total: ${score.total.scaled} (range ${score.total.range[0]}–${score.total.range[1]})`);
  }
  for (const it of run.irregularities) L.push(`Timing note: ${it.detail}`);
  const rows = runRows(db, run);
  const pre = rows.filter((r) => r.pretest).map((r) => r.q.id);
  if (pre.length) L.push(`Unscored pretest questions (excluded from the estimate): ${pre.join(", ")}`);
  L.push("");
  for (const { stage, session } of runSessions(db, run)) {
    L.push(`## ${stageLabel(stage)} — session ${session.id}`);
    L.push(buildTutorReport(db, session.id, { footer: false }).split("\n").slice(1).join("\n"));
  }
  L.push("---");
  L.push(`To send grades back, reply with JSON matching "ascend.tutorReview" v1 with "examRunId": "${run.id}" (instead of "sessionId") and the question ids above.`);
  return L.join("\n");
}

export interface SimulatedResult {
  runId: string;
  date: string;
  title: string;
  scope: ExamRun["scope"];
  mode: ExamRun["mode"];
  total: number | null;
  rw: number | null;
  math: number | null;
  irregular: boolean;
}

/**
 * Ascend simulation results for Exam History, derived from completed runs (never stored as
 * ExamRecords, so they cannot be mistaken for official or Bluebook results). Demo and abandoned
 * runs are left out.
 */
export function simulatedResults(db: DB): SimulatedResult[] {
  return Object.values(db.examRuns)
    .filter((r) => r.status === "completed" && !r.abandonedAt && db.adaptiveExams[r.examId]?.sourceType !== "sample")
    .flatMap((run) => {
      const s = scoreRun(db, run);
      if (!s) return [];
      return [{
        runId: run.id,
        date: localDate(new Date(run.completedAt!)),
        title: run.title,
        scope: run.scope,
        mode: run.mode,
        total: s.total?.scaled ?? null,
        rw: s.sections.rw?.status === "estimated" ? s.sections.rw.scaled : null,
        math: s.sections.math?.status === "estimated" ? s.sections.math.scaled : null,
        irregular: run.mode !== "strict" || run.irregularities.some((i) => i.kind !== "auto_submitted"),
      }];
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Item-level response data for completed runs, one row per administered question. This is the
 * kind of dataset item calibration needs (many independent examinees answering the same items);
 * aggregate scores alone cannot calibrate items. One student's runs are far too few by themselves.
 */
export function responseMatrixCsv(db: DB): string {
  // Numbers and booleans stay typed. Text a spreadsheet would read as a formula (leading
  // = + - @ tab or CR) is prefixed with an apostrophe.
  const cell = (v: unknown) => {
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["run_id", "exam_id", "scope", "mode", "completed_at", "stage", "slot", "position", "question_id", "pretest",
    "section", "domain", "skill", "difficulty", "type", "answer", "correct", "skipped", "time_ms", "irt_a", "irt_b", "irt_c", "irt_source", "invalidated", "source_type"];
  const lines = [header.join(",")];
  for (const run of Object.values(db.examRuns).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (run.status !== "completed") continue;
    const exam = db.adaptiveExams[run.examId];
    for (const row of runRows(db, run)) {
      const item = exam?.modules[row.slot]?.items.find((i) => i.questionId === row.q.id);
      const resolved = item ? resolveItem(item, row.q) : null;
      lines.push([run.id, run.examId, run.scope, run.mode, run.completedAt, row.stage, row.slot, row.number, row.q.id, row.pretest,
        row.q.section, row.q.domainId, row.q.skillId, row.q.difficulty, row.q.type, row.a?.answer, row.a ? attemptCorrectness(row.a) : "",
        row.a?.skipped, row.a?.timeMs, resolved?.params.a, resolved?.params.b, resolved?.params.c,
        resolved ? (resolved.fromLabel ? "label-estimate" : item?.irt?.source) : "", Boolean(row.q.invalidated), row.q.sourceType].map(cell).join(","));
    }
  }
  return lines.join("\n");
}

export function formatModuleTime(m: ModuleResult): string {
  return `${formatDuration(m.elapsedMs ?? m.activeMs)} of ${formatDuration(m.limitMs)}`;
}

export { domainLabel, skillLabel };
