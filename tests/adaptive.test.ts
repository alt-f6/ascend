import { describe, expect, it } from "vitest";
import { BREAK_MINUTES, EXAM_BLUEPRINT, isExamOnly, labelEstimate, resolveItem, stepsFor } from "@/lib/exam";
import {
  abandonExamRun,
  advanceRun,
  beginNextModule,
  endBreak,
  moduleSessionId,
  reconcileTimers,
  runPosition,
  startExamRun,
  submitExamModule,
} from "@/lib/exam-run";
import { routeSection } from "@/lib/routing";
import { scoreSection as scoreSectionRaw, totalScore, type SectionEstimate, type SectionScore } from "@/lib/scoring";
import { scoreRun as scoreRunRaw, runDiagnostics, buildExamRunReport } from "@/lib/exam-report";
import { eap, mle, probability } from "@/lib/irt";
import { attemptId, correctAnswerKey, invalidateQuestion, remainingMs, updateResponse } from "@/lib/session";
import { buildTutorReport, applyTutorReview } from "@/lib/tutor";
import type { DB, ExamRun } from "@/lib/types";
import { all, answerActive, at, dbWithExam, DEMO_EXAM_ID, rightAnswer, T0 } from "./adaptive-helpers";

function estimate(s: SectionScore | undefined): SectionEstimate {
  if (s?.status !== "estimated") throw new Error("expected an estimate");
  return s;
}
const scoreSection = (input: Parameters<typeof scoreSectionRaw>[0]) => estimate(scoreSectionRaw(input));
function scoreRun(db: DB, run: ExamRun, opts?: { original?: boolean }) {
  const s = scoreRunRaw(db, run, opts);
  return s && { ...s, sections: { rw: s.sections.rw && estimate(s.sections.rw), math: s.sections.math && estimate(s.sections.math) } };
}

function start(db: DB, scope: "full" | "rw" | "math" = "full", mode: "strict" | "untimed" = "strict", now = T0) {
  return startExamRun(db, { examId: DEMO_EXAM_ID, scope, mode, now });
}

/** Take a whole run, answering every module with `pattern(stage)` and submitting at `minute` offsets. */
function takeRun(db: DB, patterns: Record<string, (q: never, i: number, pretest: boolean) => boolean | null>, scope: "full" | "rw" | "math" = "full") {
  const s = start(db, scope);
  let d = s.db;
  let minute = 0;
  for (let guard = 0; guard < 10; guard++) {
    const run = d.examRuns[s.runId];
    const pos = runPosition(d, run);
    if (pos.kind === "complete") break;
    if (pos.kind === "break") {
      minute += BREAK_MINUTES;
      d = endBreak(reconcileTimers(d, at(minute)), s.runId, at(minute));
      continue;
    }
    minute += 10;
    d = answerActive(d, s.runId, patterns[pos.stage] as never, at(minute));
    d = submitExamModule(d, s.runId, { stage: pos.stage, now: at(minute) });
  }
  return { db: d, runId: s.runId, run: d.examRuns[s.runId] };
}

describe("examination structure", () => {
  it("uses the documented module sizes, time limits, break, and order", () => {
    expect(EXAM_BLUEPRINT.rw).toEqual({ questions: 27, minutes: 32, pretest: 2 });
    expect(EXAM_BLUEPRINT.math).toEqual({ questions: 22, minutes: 35, pretest: 2 });
    expect(BREAK_MINUTES).toBe(10);
    expect(stepsFor("full")).toEqual(["rw1", "rw2", "break", "math1", "math2"]);
    const { db, run } = takeRun(dbWithExam(), { rw1: all(true), rw2: all(true), math1: all(true), math2: all(true) });
    const sessions = Object.values(run.modules).map((m) => db.sessions[m!.sessionId]);
    expect(sessions.map((s) => s.questionIds.length)).toEqual([27, 27, 22, 22]);
    expect(sessions.reduce((n, s) => n + s.questionIds.length, 0)).toBe(98);
    expect(sessions.reduce((n, s) => n + s.timeLimitMs!, 0)).toBe(134 * 60_000);
  });

  it("creates the first module with an absolute deadline and hides everything else", () => {
    const { db, runId } = start(dbWithExam());
    const run = db.examRuns[runId];
    const s = db.sessions[moduleSessionId(runId, "rw1")];
    expect(s).toMatchObject({ kind: "adaptive", mode: "timed", examRunId: runId, examSlot: "rw1", deadlineAt: T0.getTime() + 32 * 60_000 });
    expect(s.title).not.toMatch(/lower|higher/i);
    expect(run.modules.rw2).toBeUndefined();
    expect(runPosition(db, run)).toMatchObject({ kind: "module", stage: "rw1" });
  });
});

describe("routing", () => {
  const routed = (rw: boolean, math: boolean) =>
    takeRun(dbWithExam(), { rw1: all(rw), rw2: all(true), math1: all(math), math2: all(true) }).run;

  it("reaches both module 2 branches for each section, independently", () => {
    const a = routed(true, false);
    const b = routed(false, true);
    expect([a.routing.rw?.branch, a.routing.math?.branch]).toEqual(["higher", "lower"]);
    expect([b.routing.rw?.branch, b.routing.math?.branch]).toEqual(["lower", "higher"]);
    expect(a.modules.rw2?.slot).toBe("rw2-higher");
    expect(a.modules.math2?.slot).toBe("math2-lower");
    expect(b.modules.rw2?.slot).toBe("rw2-lower");
    expect(b.modules.math2?.slot).toBe("math2-higher");
  });

  it("uses the documented EAP (uniform prior, 101 points) on operational module 1 items with a median cut", () => {
    const r = routed(true, true).routing.rw!;
    expect(r).toMatchObject({ method: "theta-cut", thetaCut: 0, operationalTotal: 25, operationalCorrect: 25, configVersion: "ascend-routing-v1" });
    expect(r.theta).toBeGreaterThan(2);
    expect(r.estimatedParamCount).toBe(25);
  });

  it("ignores pretest questions, confidence and response time", () => {
    const db = dbWithExam();
    const exam = db.adaptiveExams[DEMO_EXAM_ID];
    const stage1 = exam.modules.rw1!;
    const base = stage1.items.map((i, n) => ({ questionId: i.questionId, correct: n % 3 !== 0 }));
    const decide = (responses: { questionId: string; correct: boolean | null }[]) => routeSection({ exam, section: "rw", questions: db.questions, responses, now: T0 });
    const flippedPretest = base.map((r) => (stage1.items.find((i) => i.questionId === r.questionId)!.pretest ? { ...r, correct: !r.correct } : r));
    expect({ ...decide(flippedPretest), decidedAt: "" }).toEqual({ ...decide(base), decidedAt: "" });
    // Confidence and time live on responses and never reach the router: a full run with different metadata routes identically.
    const plain = takeRun(dbWithExam(), { rw1: (_q, i) => i % 2 === 0, rw2: all(true), math1: (_q, i) => i % 2 === 0, math2: all(true) });
    expect(plain.run.routing.rw!.theta).toBeCloseTo(decide(plainResponses(plain.db, plain.run)).theta, 10);
  });

  it("honours a package-level theta cut or maximum-information routing", () => {
    const db = dbWithExam();
    const exam = db.adaptiveExams[DEMO_EXAM_ID];
    const responses = exam.modules.math1!.items.map((i) => ({ questionId: i.questionId, correct: true }));
    const high = routeSection({ exam: { ...exam, routing: { method: "theta-cut", thetaCut: 4.9 } }, section: "math", questions: db.questions, responses, now: T0 });
    expect(high.branch).toBe("lower");
    const info = routeSection({ exam: { ...exam, routing: { method: "max-information" } }, section: "math", questions: db.questions, responses, now: T0 });
    expect(info.method).toBe("max-information");
    expect(info.branch).toBe("higher");
    expect(info.information!.higher).toBeGreaterThan(info.information!.lower);
  });

  it("falls back to labelled estimates when calibration parameters are missing or unusable", () => {
    const q = { difficulty: "hard", type: "mcq" } as const;
    expect(resolveItem({ questionId: "x", pretest: false }, q)).toMatchObject({ fromLabel: true, params: labelEstimate(q) });
    const bad = { questionId: "x", pretest: false, irt: { a: Number.NaN, b: 0, c: 0.2, source: "estimated" as const } };
    expect(resolveItem(bad, q).fromLabel).toBe(true);
    const good = { questionId: "x", pretest: false, irt: { a: 1.2, b: 0.4, c: 0.1, source: "calibrated" as const, note: "Pilot 2026" } };
    expect(resolveItem(good, q)).toMatchObject({ fromLabel: false, calibrated: true, params: { a: 1.2, b: 0.4, c: 0.1 } });
  });
});

function plainResponses(db: DB, run: ExamRun) {
  const s = db.sessions[run.modules.rw1!.sessionId];
  return s.questionIds.map((qid) => ({ questionId: qid, correct: db.attempts[attemptId(s.id, qid)].correct }));
}

describe("IRT primitives", () => {
  it("computes 3PL probabilities, bounded EAP and MLE deterministically", () => {
    expect(probability(0, { a: 1, b: 0, c: 0.2 })).toBeCloseTo(0.6, 10);
    const items = Array.from({ length: 10 }, (_, i) => ({ params: { a: 1.7, b: i / 3 - 1.5, c: 0 }, correct: i < 6 }));
    const e1 = eap(items, { kind: "uniform" }, { min: -5, max: 5, points: 101 });
    expect(eap(items, { kind: "uniform" }, { min: -5, max: 5, points: 101 })).toEqual(e1);
    expect(mle(items)).toEqual(mle(items));
    expect(mle(items.map((x) => ({ ...x, correct: true })))).toEqual({ kind: "all-correct", theta: 5 });
    expect(mle(items.map((x) => ({ ...x, correct: false })))).toEqual({ kind: "all-incorrect", theta: -5 });
  });
});

describe("scoring", () => {
  const exam = () => dbWithExam();
  const grades = (db: DB, slots: string[], ok: (i: number, pretest: boolean) => boolean) => {
    const g: Record<string, boolean> = {};
    for (const slot of slots) db.adaptiveExams[DEMO_EXAM_ID].modules[slot as "rw1"]!.items.forEach((it, i) => { g[it.questionId] = ok(i, it.pretest); });
    return g;
  };

  it("maps perfect and zero patterns to the scale bounds and stays within 200–800 in steps of 10", () => {
    const db = exam();
    const ex = db.adaptiveExams[DEMO_EXAM_ID];
    const perfect = scoreSection({ exam: ex, section: "math", branch: "higher", questions: db.questions, grades: grades(db, ["math1", "math2-higher"], () => true) });
    const zero = scoreSection({ exam: ex, section: "math", branch: "lower", questions: db.questions, grades: grades(db, ["math1", "math2-lower"], () => false) });
    expect(perfect).toMatchObject({ scaled: 800, pattern: "all-correct", operationalTotal: 40, operationalCorrect: 40 });
    expect(zero).toMatchObject({ scaled: 200, pattern: "all-incorrect", operationalCorrect: 0 });
    for (let k = 0; k < 40; k += 3) {
      for (const branch of ["lower", "higher"] as const) {
        const s = scoreSection({ exam: ex, section: "rw", branch, questions: db.questions, grades: grades(db, ["rw1", `rw2-${branch}`], (i) => (i * 7) % 27 < k) });
        expect(s.scaled % 10).toBe(0);
        expect(s.scaled).toBeGreaterThanOrEqual(200);
        expect(s.scaled).toBeLessThanOrEqual(800);
        expect(s.range[0]).toBeLessThanOrEqual(s.scaled);
        expect(s.range[1]).toBeGreaterThanOrEqual(s.scaled);
        expect(scoreSection({ exam: ex, section: "rw", branch, questions: db.questions, grades: grades(db, ["rw1", `rw2-${branch}`], (i) => (i * 7) % 27 < k) })).toEqual(s);
      }
    }
  });

  it("excludes pretest questions, uses both modules, and never penalizes guessing", () => {
    const db = exam();
    const ex = db.adaptiveExams[DEMO_EXAM_ID];
    const score = (g: Record<string, boolean | null>) => scoreSection({ exam: ex, section: "rw", branch: "higher", questions: db.questions, grades: g });
    const base = grades(db, ["rw1", "rw2-higher"], (i) => i % 2 === 0);
    const flippedPretest = grades(db, ["rw1", "rw2-higher"], (i, pre) => (pre ? i % 2 !== 0 : i % 2 === 0));
    expect(score(flippedPretest)).toEqual(score(base));
    expect(score(base).operationalTotal).toBe(50);
    const m1 = ex.modules.rw1!.items.find((i) => !i.pretest && !base[i.questionId])!.questionId;
    const m2 = ex.modules["rw2-higher"]!.items.find((i) => !i.pretest && !base[i.questionId])!.questionId;
    expect(score({ ...base, [m1]: true }).theta).toBeGreaterThan(score(base).theta);
    expect(score({ ...base, [m2]: true }).theta).toBeGreaterThan(score(base).theta);
    // Wrong answers and omissions are scored identically: no guessing penalty.
    expect(score({ ...base, [m1]: null })).toEqual(score(base));
  });

  it("is monotone in correct answers and has no hardcoded lower-route cap", () => {
    const db = exam();
    const ex = db.adaptiveExams[DEMO_EXAM_ID];
    const order = [...ex.modules.math1!.items, ...ex.modules["math2-lower"]!.items].filter((i) => !i.pretest).map((i) => i.questionId);
    let g: Record<string, boolean> = Object.fromEntries(order.map((id) => [id, false]));
    let prev = -Infinity;
    for (const id of order) {
      g = { ...g, [id]: true };
      const s = scoreSection({ exam: ex, section: "math", branch: "lower", questions: db.questions, grades: g });
      expect(s.theta).toBeGreaterThanOrEqual(prev - 1e-6);
      prev = s.theta;
    }
    // Strong lower-route performance (half of module 1, all of module 2) is limited only by item information.
    const strong = grades(db, ["math1", "math2-lower"], (i) => i % 2 === 0);
    for (const it of ex.modules["math2-lower"]!.items) strong[it.questionId] = true;
    const lower = scoreSection({ exam: ex, section: "math", branch: "lower", questions: db.questions, grades: strong });
    expect(lower.scaled).toBeLessThan(800);
    expect(lower.scaled).toBeGreaterThan(400);
  });

  it("reports totals of 400–1600 with combined ranges", () => {
    const { db, run } = takeRun(dbWithExam(), { rw1: (_q, i) => i % 3 !== 0, rw2: (_q, i) => i % 2 === 0, math1: all(true), math2: (_q, i) => i !== 5 });
    const s = scoreRun(db, run)!;
    expect(s.label).toBe("Estimated SAT Score — Unofficial Simulation");
    expect(s.total!.scaled).toBe(s.sections.rw!.scaled + s.sections.math!.scaled);
    expect(s.total!.scaled).toBeGreaterThanOrEqual(400);
    expect(s.total!.scaled).toBeLessThanOrEqual(1600);
    expect(s.total!.range[0]).toBeLessThanOrEqual(s.total!.scaled);
    expect(totalScore(s.sections.rw!, s.sections.math!)).toEqual(s.total);
    expect(scoreRun(db, run)).toEqual(s);
  });
});

describe("examination state machine", () => {
  it("locks a submitted module and starts module 2 immediately after early submission", () => {
    const { db, runId } = start(dbWithExam());
    const answered = answerActive(db, runId, all(true), at(5));
    const next = submitExamModule(answered, runId, { stage: "rw1", now: at(6) });
    const m1 = next.sessions[moduleSessionId(runId, "rw1")];
    expect(m1.status).toBe("submitted");
    expect(updateResponse(m1, m1.questionIds[0], { answer: "A" }, at(7).getTime())).toBe(m1);
    const m2 = next.sessions[moduleSessionId(runId, "rw2")];
    expect(m2).toMatchObject({ status: "in_progress", deadlineAt: at(6).getTime() + 32 * 60_000, examSlot: "rw2-higher" });
    expect(runPosition(next, next.examRuns[runId])).toMatchObject({ kind: "module", stage: "rw2" });
    // Duplicate submission is a no-op for the locked module and cannot double-count attempts.
    const attempts = Object.keys(next.attempts).length;
    const again = submitExamModule(next, runId, { stage: "rw1", now: at(6) });
    expect(again).toBe(next);
    expect(Object.keys(again.attempts).length).toBe(attempts);
    expect(again.sessions[moduleSessionId(runId, "rw2")].status).toBe("in_progress");
    expect(beginNextModule(next, runId, at(7))).toBe(next);
  });

  it("auto-submits on expiry and records late starts instead of consuming the next module's time", () => {
    const { db, runId } = start(dbWithExam());
    const answered = answerActive(db, runId, all(false), at(1));
    const away = reconcileTimers(answered, at(32 + 30));
    const run = away.examRuns[runId];
    expect(away.sessions[moduleSessionId(runId, "rw1")]).toMatchObject({ status: "submitted", autoSubmitted: true, submittedAt: at(32).toISOString() });
    expect(run.routing.rw!.branch).toBe("lower");
    expect(run.irregularities.map((x) => x.kind)).toEqual(["auto_submitted"]);
    expect(runPosition(away, run)).toMatchObject({ kind: "module", stage: "rw2", session: null });
    const resumed = beginNextModule(away, runId, at(32 + 30));
    expect(resumed.sessions[moduleSessionId(runId, "rw2")].deadlineAt).toBe(at(62).getTime() + 32 * 60_000);
    expect(resumed.examRuns[runId].irregularities.map((x) => x.kind)).toEqual(["auto_submitted", "late_start"]);
  });

  it("recovers from refreshes without resetting the clock", () => {
    const { db, runId } = start(dbWithExam());
    const answered = answerActive(db, runId, (_q, i) => (i < 3 ? true : null), at(4));
    const restored = JSON.parse(JSON.stringify(answered)) as DB;
    const recovered = reconcileTimers(restored, at(10));
    const s = recovered.sessions[moduleSessionId(runId, "rw1")];
    expect(s.deadlineAt).toBe(T0.getTime() + 32 * 60_000);
    expect(remainingMs(s, at(10).getTime())).toBe(22 * 60_000);
    expect(Object.values(s.responses).filter((r) => r.answer).length).toBe(3);
    expect(beginNextModule(recovered, runId, at(10))).toBe(recovered);
  });

  it("enforces the scheduled break in strict mode and recovers it after closing the browser", () => {
    let d = start(dbWithExam()).db;
    const runId = Object.keys(d.examRuns)[0];
    d = submitExamModule(answerActive(d, runId, all(true), at(10)), runId, { stage: "rw1", now: at(10) });
    d = submitExamModule(answerActive(d, runId, all(true), at(20)), runId, { stage: "rw2", now: at(20) });
    const run = d.examRuns[runId];
    expect(run.break).toEqual({ startedAt: at(20).toISOString(), deadlineAt: at(30).getTime() });
    expect(runPosition(d, run).kind).toBe("break");
    expect(endBreak(d, runId, at(25))).toBe(d);
    // Browser closed through the break; the break ends on schedule and Math waits for the student.
    const back = reconcileTimers(JSON.parse(JSON.stringify(d)) as DB, at(45));
    expect(back.examRuns[runId].break!.endedAt).toBe(at(30).toISOString());
    expect(runPosition(back, back.examRuns[runId])).toMatchObject({ kind: "module", stage: "math1", session: null });
    const math = endBreak(back, runId, at(45));
    expect(math.sessions[moduleSessionId(runId, "math1")].deadlineAt).toBe(at(45).getTime() + 35 * 60_000);
    expect(math.examRuns[runId].irregularities.at(-1)).toMatchObject({ kind: "break_overrun", step: "math1" });
  });

  it("supports untimed practice mode with no deadlines and an optional break", () => {
    const started = start(dbWithExam(), "full", "untimed");
    const runId = started.runId;
    let d = started.db;
    expect(d.sessions[moduleSessionId(runId, "rw1")]).toMatchObject({ mode: "diagnostic", deadlineAt: null, timeLimitMs: null });
    d = submitExamModule(d, runId, { stage: "rw1", now: at(90) });
    d = submitExamModule(d, runId, { stage: "rw2", now: at(200) });
    expect(d.examRuns[runId].break!.deadlineAt).toBeNull();
    d = endBreak(d, runId, at(201));
    expect(d.sessions[moduleSessionId(runId, "math1")].status).toBe("in_progress");
    expect(d.examRuns[runId].irregularities).toEqual([]);
  });

  it("runs single-section tests and completes with a section estimate", () => {
    const { db, run } = takeRun(dbWithExam(), { math1: all(true), math2: all(true) }, "math");
    expect(run.steps).toEqual(["math1", "math2"]);
    expect(run.status).toBe("completed");
    const s = scoreRun(db, run)!;
    expect(s.sections.math!.scaled).toBe(800);
    expect(s.sections.rw).toBeUndefined();
    expect(s.total).toBeNull();
  });

  it("allows one active test, refuses incomplete packages, and abandons without a score", () => {
    const { db, runId } = start(dbWithExam());
    expect(() => start(db)).toThrow(/Finish or abandon/);
    const abandoned = abandonExamRun(answerActive(db, runId, all(true), at(3)), runId, at(4));
    const run = abandoned.examRuns[runId];
    expect(run).toMatchObject({ status: "completed", abandonedAt: at(4).toISOString() });
    expect(abandoned.sessions[moduleSessionId(runId, "rw1")].status).toBe("submitted");
    expect(scoreRunRaw(abandoned, run)).toBeNull();
    const incomplete = dbWithExam();
    const exam = incomplete.adaptiveExams[DEMO_EXAM_ID];
    const { "math2-higher": _drop, ...modules } = exam.modules;
    void _drop;
    const partial = { ...incomplete, adaptiveExams: { [DEMO_EXAM_ID]: { ...exam, modules } } };
    expect(() => start(partial)).toThrow(/incomplete/);
    expect(start(partial, "rw").runId).toBeTruthy();
  });

  it("gives competing tabs the same deterministic module session", () => {
    const { db, runId } = start(dbWithExam());
    const waiting = reconcileTimers(db, at(40));
    const tabA = beginNextModule(waiting, runId, at(40));
    const tabB = beginNextModule(waiting, runId, at(40));
    expect(tabA.examRuns[runId].modules.rw2).toEqual(tabB.examRuns[runId].modules.rw2);
    expect(tabA.sessions[moduleSessionId(runId, "rw2")]).toMatchObject({ id: tabB.sessions[moduleSessionId(runId, "rw2")].id, deadlineAt: tabB.sessions[moduleSessionId(runId, "rw2")].deadlineAt });
    // A tab that sees the other's session links to it instead of starting a second clock.
    const unlinked = { ...tabA, examRuns: { ...tabA.examRuns, [runId]: { ...tabA.examRuns[runId], modules: { rw1: tabA.examRuns[runId].modules.rw1 } } } };
    const linked = beginNextModule(unlinked, runId, at(41));
    expect(linked.sessions[moduleSessionId(runId, "rw2")]).toBe(tabA.sessions[moduleSessionId(runId, "rw2")]);
    expect(beginNextModule(tabA, runId, at(41))).toBe(tabA);
  });
});

describe("results, analytics and corrections", () => {
  const finished = (sample = false) => takeRun(dbWithExam({ sample }), { rw1: (_q, i) => i % 4 !== 0, rw2: (_q, i) => i % 3 !== 0, math1: (_q, i) => i % 2 === 0, math2: (_q, i) => i % 3 === 0 });

  it("reports scored and unscored counts and module breakdowns", () => {
    const { db, run } = finished();
    const d = runDiagnostics(db, run);
    expect(d.rows).toHaveLength(98);
    expect(d.scored.n).toBe(90);
    expect(d.pretest.n).toBe(8);
    expect(d.modules.map((m) => m.total)).toEqual([27, 27, 22, 22]);
    expect(Object.values(d.byDomain).reduce((n, t) => n + t.n, 0)).toBe(90);
  });

  it("feeds attempts into analytics exactly once and keeps demo runs out", async () => {
    const { statsBy } = await import("@/lib/mastery");
    const { totals } = await import("@/lib/analytics");
    const { db, run } = finished();
    expect(totals(db).total).toBe(98);
    const again = reconcileTimers(advanceRun(db, run.id, at(500)), at(600));
    expect(Object.keys(again.attempts)).toHaveLength(98);
    const skills = statsBy(again, "section");
    expect(skills.rw.attempts + skills.math.attempts).toBe(98);
    expect(totals(finished(true).db).total).toBe(0);
  });

  it("keeps the administered route and original estimate through key corrections and invalidation", () => {
    const { db, run } = finished();
    const before = scoreRun(db, run)!;
    const s1 = db.sessions[run.modules.math1!.sessionId];
    const exam = db.adaptiveExams[DEMO_EXAM_ID];
    const wrongOp = s1.questionIds.find((qid) => !db.attempts[attemptId(s1.id, qid)].correct && !exam.modules.math1!.items.find((i) => i.questionId === qid)!.pretest)!;
    const answer = db.attempts[attemptId(s1.id, wrongOp)].answer!;
    const corrected = correctAnswerKey(db, wrongOp, answer, "Key error", at(700));
    expect(corrected.examRuns[run.id].routing).toEqual(run.routing);
    expect(scoreRun(corrected, run)!.sections.math!.theta).toBeGreaterThan(before.sections.math!.theta);
    expect(scoreRun(corrected, run, { original: true })).toEqual(before);
    const invalid = invalidateQuestion(corrected, wrongOp, "Ambiguous", at(701));
    expect(scoreRun(invalid, run)!.sections.math!.operationalTotal).toBe(39);
    expect(scoreRun(invalid, run, { original: true })).toEqual(before);
    expect(runDiagnostics(invalid, run).invalidated).toBe(1);
  });

  it("seals module reports until completion and accepts exam-wide tutor reviews", () => {
    const { db, runId } = start(dbWithExam());
    const submitted = submitExamModule(answerActive(db, runId, all(false), at(1)), runId, { stage: "rw1", now: at(2) });
    const m1 = moduleSessionId(runId, "rw1");
    expect(buildTutorReport(submitted, m1)).toBe("");
    const early = applyTutorReview(submitted, JSON.stringify({ schemaVersion: 1, kind: "ascend.tutorReview", sessionId: m1, grades: [] }));
    expect(early.ok).toBe(false);
    const { db: done, run } = finished();
    const report = buildExamRunReport(done, run.id);
    expect(report).toContain("Estimated SAT Score — Unofficial Simulation");
    expect(report).toContain(run.id);
    const math2 = done.sessions[run.modules.math2!.sessionId];
    const qid = math2.questionIds.find((x) => !done.attempts[attemptId(math2.id, x)].correct && !done.attempts[attemptId(math2.id, x)].skipped)!;
    const review = applyTutorReview(done, JSON.stringify({ schemaVersion: 1, kind: "ascend.tutorReview", examRunId: run.id, grades: [{ questionId: qid, correct: true, errorType: "misreading" }] }), at(800));
    expect(review.ok).toBe(true);
    expect(review.db!.attempts[attemptId(math2.id, qid)]).toMatchObject({ correct: true, gradeSource: "tutor", originalCorrect: false });
    expect(applyTutorReview(done, JSON.stringify({ schemaVersion: 1, kind: "ascend.tutorReview", grades: [] })).ok).toBe(false);
  });

  it("keeps examination questions out of practice pools", () => {
    const db = dbWithExam();
    const q = db.questions[db.adaptiveExams[DEMO_EXAM_ID].modules.rw1!.items[0].questionId];
    expect(isExamOnly(q)).toBe(true);
    expect(q.setIds).toEqual([]);
    expect(rightAnswer(q)).toBeTruthy();
  });
});
