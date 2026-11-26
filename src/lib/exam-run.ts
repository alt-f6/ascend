import { availableScopes, BREAK_MINUTES, EXAM_BLUEPRINT, SLOT_INFO, slotsFor, STAGE_INFO, stageLabel, stepsFor } from "./exam";
import { uid } from "./ids";
import { CURRENT_ROUTING_VERSION, ROUTING_CONFIGS, routeSection } from "./routing";
import { CURRENT_SCORING_VERSION, SCORING_CONFIGS } from "./scoring";
import { attemptCorrectness, attemptId, createSession, MAX_TICK_MS, submitExpiredSessions, submitSession } from "./session";
import type { DB, ExamRun, ExamRunMode, ExamScope, ExamStage, ExamStep, ModuleSlotId, Session } from "./types";

/**
 * Persistent state machine for a multistage adaptive practice test.
 *
 * Steps run in a fixed order (R&W 1 → R&W 2 → break → Math 1 → Math 2). Each module is an
 * ordinary Session with an absolute deadline, so refreshes, closed tabs and other tabs never
 * reset a clock. A submitted module can never be reopened: its Session is final and the run
 * only ever moves forward. All transitions are pure, idempotent (db) => db functions.
 *
 * A module's clock starts when the student is present to begin it. When the student submits
 * (or time expires while the player is open) the next module begins immediately. When a
 * module expires while the student is away, the next module waits and the delay is recorded
 * as a timing irregularity rather than silently consuming the next module's time.
 */

export const LATE_START_GRACE_MS = 60_000;

/** Only a timely callback during continuous presence can start the next module's clock. */
export function expiryObservedWhilePresent(deadlineAt: number, now: number, continuousPresence: boolean, callbackGapMs: number): boolean {
  const overdueMs = now - deadlineAt;
  return continuousPresence && callbackGapMs <= MAX_TICK_MS && overdueMs >= 0 && overdueMs <= MAX_TICK_MS;
}

export function moduleSessionId(runId: string, stage: ExamStage): string {
  return `${runId}-${stage}`;
}

export type RunPosition =
  | { kind: "module"; stage: ExamStage; session: Session | null }
  | { kind: "break"; startedAt: string | null; deadlineAt: number | null }
  | { kind: "complete" };

export function runPosition(db: DB, run: ExamRun): RunPosition {
  if (run.status === "completed") return { kind: "complete" };
  for (const step of run.steps) {
    if (step === "break") {
      if (!run.break?.endedAt) return { kind: "break", startedAt: run.break?.startedAt ?? null, deadlineAt: run.break?.deadlineAt ?? null };
      continue;
    }
    const ref = run.modules[step];
    const s = ref ? db.sessions[ref.sessionId] : undefined;
    if (!s || s.status !== "submitted") return { kind: "module", stage: step, session: s ?? null };
  }
  return { kind: "complete" };
}

export function findActiveRun(db: DB): ExamRun | undefined {
  return Object.values(db.examRuns).find((r) => r.status === "in_progress");
}

function withRun(db: DB, run: ExamRun): DB {
  return { ...db, examRuns: { ...db.examRuns, [run.id]: run } };
}

function sessionOf(db: DB, run: ExamRun, stage: ExamStage): Session | undefined {
  const ref = run.modules[stage];
  return ref ? db.sessions[ref.sessionId] : undefined;
}

/** When the step before `index` finished, or null for the first step. */
function previousFinishedAt(db: DB, run: ExamRun, index: number): number | null {
  const prev = run.steps[index - 1];
  if (!prev) return null;
  if (prev === "break") return run.break?.endedAt ? Date.parse(run.break.endedAt) : null;
  const s = sessionOf(db, run, prev);
  return s?.submittedAt ? Date.parse(s.submittedAt) : null;
}

/**
 * Record routing decisions, open/close the break, flag irregularities and complete the run.
 * Never starts a module (that requires the student to be present).
 */
export function advanceRun(db: DB, runId: string, now = new Date()): DB {
  const original = db.examRuns[runId];
  if (!original || original.status === "completed") return db;
  let run = original;
  const exam = db.adaptiveExams[run.examId];
  const at = now.toISOString();
  let finished = true;
  for (let i = 0; i < run.steps.length; i++) {
    const step = run.steps[i];
    if (step === "break") {
      if (!run.break) {
        const started = previousFinishedAt(db, run, i) ?? now.getTime();
        run = { ...run, break: { startedAt: new Date(started).toISOString(), deadlineAt: run.mode === "strict" ? started + BREAK_MINUTES * 60_000 : null } };
      }
      if (!run.break!.endedAt) {
        const deadline = run.break!.deadlineAt;
        if (deadline === null || now.getTime() < deadline) {
          finished = false;
          break;
        }
        run = { ...run, break: { ...run.break!, endedAt: new Date(deadline).toISOString() } };
      }
      continue;
    }
    const s = sessionOf(db, run, step);
    if (!s || s.status !== "submitted") {
      finished = false;
      break;
    }
    const { section, stage } = STAGE_INFO[step];
    if (stage === 1 && !run.routing[section]) {
      if (!exam) throw new Error(`Exam ${run.examId} is missing`);
      const decision = routeSection({
        exam, section, questions: db.questions, configVersion: run.routingVersion,
        now: s.submittedAt ? new Date(s.submittedAt) : now,
        responses: s.questionIds.map((qid) => {
          const a = db.attempts[attemptId(s.id, qid)];
          return { questionId: qid, correct: a ? attemptCorrectness(a) : null };
        }),
      });
      run = { ...run, routing: { ...run.routing, [section]: decision } };
    }
    if (s.autoSubmitted && !run.irregularities.some((x) => x.kind === "auto_submitted" && x.step === step))
      run = { ...run, irregularities: [...run.irregularities, { at: s.submittedAt ?? at, kind: "auto_submitted", step, detail: `${stageLabel(step)} was submitted automatically when time expired.` }] };
  }
  if (finished) {
    const last = [...run.steps].reverse().find((x): x is ExamStage => x !== "break");
    run = { ...run, status: "completed", completedAt: (last && sessionOf(db, run, last)?.submittedAt) ?? at, completionInputs: completionInputs(db, run) };
  }
  return run === original ? db : withRun(db, run);
}

/** Grades and exclusions of every administered question at the moment the run completes. */
function completionInputs(db: DB, run: ExamRun): NonNullable<ExamRun["completionInputs"]> {
  const grades: Record<string, boolean | null> = {};
  const excluded: string[] = [];
  for (const step of run.steps) {
    if (step === "break") continue;
    const s = sessionOf(db, run, step);
    for (const qid of s?.questionIds ?? []) {
      const a = db.attempts[attemptId(s!.id, qid)];
      grades[qid] = a ? attemptCorrectness(a) : null;
      if (db.questions[qid]?.invalidated) excluded.push(qid);
    }
  }
  return { grades, excluded };
}

function moduleQuestions(db: DB, run: ExamRun, stage: ExamStage): { slot: ModuleSlotId; questionIds: string[] } {
  const exam = db.adaptiveExams[run.examId];
  if (!exam) throw new Error(`Exam ${run.examId} is missing`);
  const { section, stage: n } = STAGE_INFO[stage];
  const slots = slotsFor(section);
  let slot: ModuleSlotId = slots.stage1;
  if (n === 2) {
    const route = run.routing[section];
    if (!route) throw new Error("Module 2 cannot start before module 1 is routed");
    slot = route.branch === "higher" ? slots.higher : slots.lower;
  }
  const m = exam.modules[slot];
  if (!m) throw new Error(`Exam ${exam.id} is missing module ${slot}`);
  return { slot, questionIds: m.items.map((i) => i.questionId) };
}

/** Start the clock of the next module if the run is waiting for one. Idempotent. */
export function beginNextModule(db: DB, runId: string, now = new Date()): DB {
  const next = advanceRun(db, runId, now);
  const run = next.examRuns[runId];
  if (!run) return next;
  const pos = runPosition(next, run);
  if (pos.kind !== "module" || pos.session) return next;
  const stage = pos.stage;
  const sessionId = moduleSessionId(run.id, stage);
  if (next.sessions[sessionId]) {
    // Another tab already began this module; link it rather than creating a second clock.
    return withRun(next, { ...run, modules: { ...run.modules, [stage]: { slot: next.sessions[sessionId].examSlot!, sessionId } } });
  }
  const exam = next.adaptiveExams[run.examId];
  const { slot, questionIds } = moduleQuestions(next, run, stage);
  const { section } = STAGE_INFO[stage];
  const strict = run.mode === "strict";
  const base = createSession({
    title: `${exam?.title ?? run.title} · ${stageLabel(stage)}`,
    questionIds,
    mode: strict ? "timed" : "diagnostic",
    kind: "adaptive",
    setId: null,
    timeLimitMinutes: EXAM_BLUEPRINT[section].minutes,
    timed: strict,
    now,
  });
  const session: Session = { ...base, id: sessionId, examRunId: run.id, examSlot: slot };
  let updated: ExamRun = { ...run, modules: { ...run.modules, [stage]: { slot, sessionId } } };
  const index = run.steps.indexOf(stage);
  const ready = previousFinishedAt(next, run, index);
  if (strict && ready !== null && now.getTime() - ready > LATE_START_GRACE_MS) {
    const minutes = Math.round((now.getTime() - ready) / 60_000);
    const afterBreak = run.steps[index - 1] === "break";
    updated = {
      ...updated,
      irregularities: [...updated.irregularities, {
        at: now.toISOString(),
        kind: afterBreak ? "break_overrun" : "late_start",
        step: stage,
        detail: afterBreak
          ? `${stageLabel(stage)} began ${minutes} min after the 10-minute break ended.`
          : `${stageLabel(stage)} began ${minutes} min after the previous module ended.`,
      }],
    };
  }
  return withRun({ ...next, sessions: { ...next.sessions, [sessionId]: session } }, updated);
}

export function startExamRun(db: DB, params: { examId: string; scope: ExamScope; mode: ExamRunMode; now?: Date }): { db: DB; runId: string } {
  const now = params.now ?? new Date();
  const exam = db.adaptiveExams[params.examId];
  if (!exam) throw new Error("This practice test does not exist.");
  if (!availableScopes(exam).includes(params.scope)) throw new Error("This practice test is incomplete for the selected sections.");
  const active = findActiveRun(db);
  if (active) throw new Error(`Finish or abandon “${active.title}” before starting another test.`);
  const run: ExamRun = {
    id: uid("r"),
    examId: exam.id,
    title: exam.title,
    scope: params.scope,
    mode: params.mode,
    status: "in_progress",
    steps: stepsFor(params.scope),
    modules: {},
    routing: {},
    break: null,
    irregularities: [],
    routingVersion: CURRENT_ROUTING_VERSION,
    scoringVersion: CURRENT_SCORING_VERSION,
    createdAt: now.toISOString(),
  };
  return { db: beginNextModule(withRun(db, run), run.id, now), runId: run.id };
}

/**
 * Submit the active module (early submission or expiry while the student is present) and,
 * unless the break follows, begin the next module straight away. `stage` names the module the
 * caller is showing, so a duplicate or stale submission never submits the following module.
 */
export function submitExamModule(db: DB, runId: string, opts: { stage: ExamStage; now?: Date; auto?: boolean; beginNext?: boolean }): DB {
  const now = opts.now ?? new Date();
  const run = db.examRuns[runId];
  if (!run) return db;
  const pos = runPosition(db, run);
  if (pos.kind !== "module" || !pos.session || pos.stage !== opts.stage) return advanceRun(db, runId, now);
  const submitted = advanceRun(submitSession(db, pos.session.id, { now, auto: opts.auto }), runId, now);
  const after = submitted.examRuns[runId];
  const next = after ? runPosition(submitted, after) : null;
  // A player that is hidden or closed is not a present student: leave the next module waiting.
  return next?.kind === "module" && !next.session && opts.beginNext !== false ? beginNextModule(submitted, runId, now) : submitted;
}

/**
 * Resume testing after the break and begin the next module. In strict mode the scheduled break
 * cannot be ended early (as in the real administration); untimed practice may continue at any time.
 */
export function endBreak(db: DB, runId: string, now = new Date()): DB {
  const advanced = advanceRun(db, runId, now);
  const run = advanced.examRuns[runId];
  if (!run) return advanced;
  const pos = runPosition(advanced, run);
  if (pos.kind !== "break" || !run.break) return beginNextModule(advanced, runId, now);
  if (run.mode === "strict") return advanced;
  return beginNextModule(withRun(advanced, { ...run, break: { ...run.break, endedAt: now.toISOString() } }), runId, now);
}

/** Stop a test early. The active module is graded and kept; no score is reported. */
/**
 * Stop a test early. This is its own terminal transition: the run never passes through normal
 * completion, so no estimate is produced even when the final module was in progress. Submitted
 * modules are kept; in the active module only answered questions become attempts.
 */
export function abandonExamRun(db: DB, runId: string, now = new Date()): DB {
  const run = db.examRuns[runId];
  if (!run || run.status === "completed") return db;
  const pos = runPosition(db, run);
  const graded = pos.kind === "module" && pos.session ? submitSession(db, pos.session.id, { now, answeredOnly: true }) : db;
  const iso = now.toISOString();
  return withRun(graded, { ...run, status: "completed", completedAt: iso, abandonedAt: iso });
}

export function advanceExamRuns(db: DB, now = new Date()): DB {
  return Object.values(db.examRuns)
    .filter((r) => r.status === "in_progress")
    .reduce((next, r) => advanceRun(next, r.id, now), db);
}

/** Submit expired sessions, then move adaptive runs forward. Use wherever expiry is checked. */
export function reconcileTimers(db: DB, now = new Date()): DB {
  return advanceExamRuns(submitExpiredSessions(db, now), now);
}

/** Next wall-clock instant at which reconcileTimers would change something. */
export function nextBreakDeadline(db: DB): number {
  return Object.values(db.examRuns).reduce((min, r) =>
    r.status === "in_progress" && r.break && !r.break.endedAt && r.break.deadlineAt !== null ? Math.min(min, r.break.deadlineAt) : min, Infinity);
}

export function runSessions(db: DB, run: ExamRun): { stage: ExamStage; session: Session }[] {
  return run.steps
    .filter((s): s is ExamStage => s !== "break")
    .map((stage) => ({ stage, session: sessionOf(db, run, stage) }))
    .filter((x): x is { stage: ExamStage; session: Session } => Boolean(x.session));
}

export function isStepDone(db: DB, run: ExamRun, step: ExamStep): boolean {
  if (step === "break") return Boolean(run.break?.endedAt);
  return sessionOf(db, run, step)?.status === "submitted";
}

/**
 * Structural validation of adaptive exams, runs and their module sessions, used before a backup
 * replaces stored data. Returns readable problems; an empty list means the graph is consistent.
 */
export function validateAdaptiveGraph(db: DB): string[] {
  const problems: string[] = [];
  for (const exam of Object.values(db.adaptiveExams)) {
    for (const [slot, m] of Object.entries(exam.modules)) {
      const info = SLOT_INFO[slot as ModuleSlotId];
      if (!m || !info || m.slot !== slot || m.section !== info.section || !exam.sections.includes(info.section))
        problems.push(`Exam ${exam.id}: module slot ${slot} is inconsistent`);
      else if (m.items.some((i) => !Object.hasOwn(db.questions, i.questionId)))
        problems.push(`Exam ${exam.id}: module ${slot} references a missing question`);
    }
  }
  const active = Object.values(db.examRuns).filter((r) => r.status === "in_progress");
  if (active.length > 1) problems.push(`${active.length} practice tests are in progress; only one is allowed`);
  for (const run of Object.values(db.examRuns)) {
    const where = `Practice test ${run.id}`;
    const exam = Object.hasOwn(db.adaptiveExams, run.examId) ? db.adaptiveExams[run.examId] : undefined;
    if (!exam) {
      problems.push(`${where}: exam ${run.examId} is missing`);
      continue;
    }
    if (JSON.stringify(run.steps) !== JSON.stringify(stepsFor(run.scope))) problems.push(`${where}: steps do not match its scope`);
    if (!availableScopes(exam).includes(run.scope)) problems.push(`${where}: exam lacks modules required by its scope`);
    if (!Object.hasOwn(ROUTING_CONFIGS, run.routingVersion)) problems.push(`${where}: unsupported routing version ${run.routingVersion}`);
    if (!Object.hasOwn(SCORING_CONFIGS, run.scoringVersion)) problems.push(`${where}: unsupported scoring version ${run.scoringVersion}`);
    const completed = run.status === "completed";
    if (completed !== Boolean(run.completedAt) || (run.abandonedAt && !completed)) problems.push(`${where}: inconsistent terminal state`);
    if (run.break && !run.steps.includes("break")) problems.push(`${where}: has a break but its scope has none`);
    const lastModule = run.steps.findLast((step) => step !== "break" && run.modules[step]);
    let blocked = false;
    for (const step of run.steps) {
      if (step === "break") {
        if (run.modules.math1 && !run.break?.endedAt) problems.push(`${where}: Math began before the break ended`);
        blocked ||= !run.break?.endedAt;
        continue;
      }
      const ref = run.modules[step];
      if (!ref) {
        blocked = true;
        continue;
      }
      const s = Object.hasOwn(db.sessions, ref.sessionId) ? db.sessions[ref.sessionId] : undefined;
      const { section, stage } = STAGE_INFO[step];
      const info = SLOT_INFO[ref.slot];
      const administered = exam.modules[ref.slot];
      if (!s || s.examRunId !== run.id || s.examSlot !== ref.slot || s.kind !== "adaptive") {
        problems.push(`${where}: ${step} does not link to its module session`);
        continue;
      }
      if (!info || info.section !== section || info.stage !== stage || !administered
        || JSON.stringify(s.questionIds) !== JSON.stringify(administered.items.map((i) => i.questionId)))
        problems.push(`${where}: ${step} was administered from the wrong module`);
      if (stage === 2 && info && run.routing[section]?.branch !== info.branch) problems.push(`${where}: ${step} does not follow the recorded route`);
      if (blocked) problems.push(`${where}: ${step} began before an earlier step finished`);
      if (s.status !== "submitted") {
        if (completed) problems.push(`${where}: completed with an unsubmitted module`);
        blocked = true;
        continue;
      }
      // Abandoning a module records only answered items. An ordinary submission records skips too.
      const abandonedModule = run.abandonedAt && step === lastModule
        && (s.submittedAt === run.abandonedAt || (s.autoSubmitted && s.deadlineAt !== null
          && s.submittedAt === new Date(s.deadlineAt).toISOString() && Date.parse(run.abandonedAt) >= s.deadlineAt))
        && (stage !== 1 || !run.routing[section]) && !(step === "rw2" && run.break);
      if (s.questionIds.some((qid) => (!abandonedModule || s.responses[qid]?.answer?.trim())
        && !Object.hasOwn(db.attempts, attemptId(s.id, qid))))
        problems.push(`${where}: ${step} is missing attempts for submitted questions`);
    }
    if (completed && !run.abandonedAt && run.steps.some((x) => x !== "break" && !run.modules[x])) problems.push(`${where}: completed without every module`);
  }
  for (const s of Object.values(db.sessions)) {
    if (s.examRunId === undefined) continue;
    const run = Object.hasOwn(db.examRuns, s.examRunId) ? db.examRuns[s.examRunId] : undefined;
    if (!run || !Object.values(run.modules).some((m) => m?.sessionId === s.id)) problems.push(`Session ${s.id} belongs to no practice test`);
  }
  return problems;
}
