import { afterEach, describe, expect, it } from "vitest";
import { createBackup, emptyDB, parseBackup, recoveryExport } from "@/lib/db";
import { isExamOnly } from "@/lib/exam";
import { buildDemoExam } from "@/lib/exam-demo";
import { applyExamImport, previewExamImport } from "@/lib/exam-import";
import { responseMatrixCsv, runDiagnostics, scoreRun, simulatedResults } from "@/lib/exam-report";
import { abandonExamRun, endBreak, expiryObservedWhilePresent, findActiveRun, moduleSessionId, reconcileTimers, runPosition, startExamRun, submitExamModule } from "@/lib/exam-run";
import { isValidParams, mle } from "@/lib/irt";
import { applyPracticeSetImport, previewPracticeSetImport } from "@/lib/importer";
import { routeSection } from "@/lib/routing";
import { irtInputSchema } from "@/lib/schemas";
import { invalidateQuestion, restoreQuestion, updateResponse } from "@/lib/session";
import { createMemoryAdapter, type StorageAdapter } from "@/lib/storage";
import { __resetStore, discardUnsaved, flush, getDB, getRecoveryDownload, initStore, mutate } from "@/lib/store";
import type { DB, ExamStage, Question } from "@/lib/types";
import { all, answerActive, at, dbWithExam, DEMO_EXAM_ID, T0 } from "./adaptive-helpers";
import { makeSetJson } from "./helpers";

type Pattern = (q: Question, i: number, pretest: boolean) => boolean | null;

function takeRun(db: DB, patterns: Partial<Record<ExamStage, Pattern>>, scope: "full" | "rw" | "math" = "full") {
  const s = startExamRun(db, { examId: DEMO_EXAM_ID, scope, mode: "untimed", now: T0 });
  let d = s.db;
  for (let minute = 1; minute < 20; minute++) {
    const pos = runPosition(d, d.examRuns[s.runId]);
    if (pos.kind === "complete") break;
    if (pos.kind === "module") d = submitExamModule(answerActive(d, s.runId, patterns[pos.stage] ?? all(true), at(minute)), s.runId, { stage: pos.stage, now: at(minute) });
    else d = endBreak(reconcileTimers(d, at(minute)), s.runId, at(minute));
  }
  return { db: d, runId: s.runId };
}

describe("P1 hidden-tab expiry", () => {
  it("starts the next clock only when an on-time callback observes continuous presence", () => {
    const deadline = at(35).getTime();
    expect(expiryObservedWhilePresent(deadline, deadline + 300, true, 1_000)).toBe(true);
    // A resumed document may be visible at this point, with no callbacks while it was hidden.
    expect(expiryObservedWhilePresent(deadline, deadline + 300, false, 1_000)).toBe(false);
    expect(expiryObservedWhilePresent(deadline, deadline + 300, true, 60_000)).toBe(false);
    expect(expiryObservedWhilePresent(deadline, deadline + 60_000, true, 1_000)).toBe(false);
  });

  it("submits only the expired module when the player is away", () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 });
    const expired = submitExamModule(db, runId, { stage: "math1", now: at(36), auto: true, beginNext: false });
    expect(expired.sessions[moduleSessionId(runId, "math1")].status).toBe("submitted");
    expect(expired.sessions[moduleSessionId(runId, "math2")]).toBeUndefined();
    expect(runPosition(expired, expired.examRuns[runId])).toMatchObject({ kind: "module", stage: "math2", session: null });
  });
});

describe("P1 abandonment", () => {
  it("never scores a run abandoned during its final module", () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 });
    const m2 = submitExamModule(answerActive(db, runId, all(true), at(5)), runId, { stage: "math1", now: at(5) });
    const abandoned = abandonExamRun(answerActive(m2, runId, all(true), at(8)), runId, at(9));
    const run = abandoned.examRuns[runId];
    expect(run.abandonedAt).toBe(at(9).toISOString());
    expect(scoreRun(abandoned, run)).toBeNull();
    expect(simulatedResults(abandoned)).toEqual([]);
  });

  it("does not turn untouched questions into attempts or mistakes", () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 });
    const s = db.sessions[moduleSessionId(runId, "math1")];
    const answered = { ...db, sessions: { ...db.sessions, [s.id]: updateResponse(s, s.questionIds[0], { answer: "A" }, at(1).getTime()) } };
    const abandoned = abandonExamRun(answered, runId, at(2));
    expect(Object.keys(abandoned.attempts)).toEqual([`${s.id}:${s.questionIds[0]}`]);
    expect(Object.values(abandoned.mistakes).every((m) => m.questionId === s.questionIds[0])).toBe(true);
    expect(abandoned.sessions[s.id].status).toBe("submitted");
  });

  it("counts submitted skips and excludes untouched items in the abandoned module", () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "untimed", now: T0 });
    const m2 = submitExamModule(db, runId, { stage: "math1", now: at(5) });
    const abandoned = abandonExamRun(m2, runId, at(9));
    const report = runDiagnostics(abandoned, abandoned.examRuns[runId]);
    expect(report.rows).toHaveLength(44);
    expect(report.scored).toEqual({ n: 20, correct: 0 });
    expect(report.pretest).toEqual({ n: 2, correct: 0 });
    expect(report.modules[1]).toMatchObject({ total: 22, answered: 0, scored: { n: 0 }, pretest: { n: 0 } });
    for (const group of [report.byDomain, report.bySkill, report.byDifficulty]) {
      expect(Object.values(group).reduce((n, tally) => n + tally.n, 0)).toBe(20);
    }
    expect(report.slowest.every((r) => r.stage === "math1")).toBe(true);
  });
});

describe("P1 score uncertainty near section bounds", () => {
  it("combines unrounded section standard errors before clipping the total", () => {
    const { db, runId } = takeRun(dbWithExam(), {});
    const score = scoreRun(db, db.examRuns[runId])!;
    const rw = score.sections.rw!;
    const math = score.sections.math!;
    if (rw.status !== "estimated" || math.status !== "estimated") throw new Error("expected estimates");
    // Independent reference from the audit: SEs 49.17 and 54.06 combine to 73.08 → 1530–1600.
    expect(rw.se).toBeCloseTo(49.17, 1);
    expect(math.se).toBeCloseTo(54.06, 1);
    expect(score.total!.range).toEqual([1530, 1600]);
  });
});

describe("P1 insufficient evidence", () => {
  const invalidateOperational = (db: DB, slot: "math1" | "math2-higher") => db.adaptiveExams[DEMO_EXAM_ID].modules[slot]!.items
    .filter((i) => !i.pretest).reduce((d, i) => invalidateQuestion(d, i.questionId, "test", T0), db);

  it("records a no-evidence route as a fallback", () => {
    const db = invalidateOperational(dbWithExam(), "math1");
    const exam = db.adaptiveExams[DEMO_EXAM_ID];
    const r = routeSection({ exam, section: "math", questions: db.questions, now: T0, responses: exam.modules.math1!.items.map((i) => ({ questionId: i.questionId, correct: true })) });
    expect(r.operationalTotal).toBe(0);
    expect(r.fallback).toBe("no-evidence");
  });

  it("withholds section and total estimates without usable evidence", () => {
    const { db, runId } = takeRun(dbWithExam(), {});
    const run = db.examRuns[runId];
    const ops = ["math1", "math2-higher"].flatMap((slot) => db.adaptiveExams[DEMO_EXAM_ID].modules[slot as "math1"]!.items.filter((i) => !i.pretest).map((i) => i.questionId));
    const none = ops.reduce((d, id) => invalidateQuestion(d, id, "test", at(100)), db);
    const s = scoreRun(none, run)!;
    expect(s.sections.math!.status).toBe("insufficient");
    expect(s.total).toBeNull();
    const one = restoreQuestion(none, ops[0]);
    expect(scoreRun(one, run)!.sections.math!.status).toBe("insufficient");
  });
});

describe("P2 numerical MLE", () => {
  it("matches analytic 2PL and Rasch solutions", () => {
    const item = { a: 1, b: 0, c: 0 };
    const r = mle([{ params: item, correct: true }, { params: item, correct: true }, { params: item, correct: false }]);
    expect(r.kind).toBe("finite");
    expect(r.theta).toBeCloseTo(Math.log(2), 6);
    const rasch = mle([-1, 0, 1, -1, 0, 1].map((b, i) => ({ params: { a: 1, b, c: 0 }, correct: i % 2 === 0 })));
    // Σ P(θ) = 3 at θ = 0 by symmetry of b around 0 with three of six correct.
    expect(rasch.theta).toBeCloseTo(0, 6);
  });

  it("reports a boundary maximum instead of a finite interior estimate", () => {
    const item = { a: 0.1, b: 0, c: 0 };
    const r = mle([{ params: item, correct: true }, { params: item, correct: true }, { params: item, correct: false }]);
    // Analytic maximum is ln(2)/0.1 ≈ 6.93, outside [−5, 5].
    expect(r).toEqual({ kind: "boundary", theta: 5 });
  });

  it("rejects effectively uninformative discrimination", () => {
    expect(isValidParams({ a: 1e-20, b: 0, c: 0 })).toBe(false);
    expect(irtInputSchema.safeParse({ a: 1e-20, b: 0, c: 0 }).success).toBe(false);
    const flat = { a: 1e-20, b: 0, c: 0 };
    expect(mle([{ params: flat, correct: true }, { params: flat, correct: true }, { params: flat, correct: false }]).kind).toBe("uninformative");
  });
});

describe("P1 backup reference graphs", () => {
  function activeBackup() {
    const { db } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "full", mode: "strict", now: T0 });
    return JSON.parse(createBackup(db));
  }

  it("rejects a run whose exam is missing", () => {
    const b = activeBackup();
    b.data.adaptiveExams = {};
    expect(parseBackup(JSON.stringify(b))).toMatchObject({ ok: false });
  });

  it("rejects unknown scoring or routing versions", () => {
    const { db, runId } = takeRun(dbWithExam(), {});
    const b = JSON.parse(createBackup(db));
    b.data.examRuns[runId].scoringVersion = "made-up";
    expect(parseBackup(JSON.stringify(b))).toMatchObject({ ok: false });
  });

  it.each(["routingVersion", "scoringVersion"])("rejects inherited configuration keys for %s", (field) => {
    const b = activeBackup();
    const runId = Object.keys(b.data.examRuns)[0];
    b.data.examRuns[runId][field] = "constructor";
    expect(parseBackup(JSON.stringify(b))).toMatchObject({ ok: false, error: expect.stringMatching(/unsupported .* version constructor/) });
  });

  it("rejects a missing future form when a run uses the scope and accepts the draft alone", () => {
    const b = activeBackup();
    delete b.data.adaptiveExams[DEMO_EXAM_ID].modules["math2-higher"];
    expect(parseBackup(JSON.stringify(b))).toMatchObject({ ok: false, error: expect.stringMatching(/lacks modules required/) });
    b.data.examRuns = {};
    b.data.sessions = {};
    expect(parseBackup(JSON.stringify(b)).ok).toBe(true);
  });

  it("requires attempts for ordinary submissions and for answered items in abandoned modules", () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "untimed", now: T0 });
    const submitted = submitExamModule(db, runId, { stage: "math1", now: at(1), beginNext: false });
    const b = JSON.parse(createBackup(submitted));
    delete b.data.attempts[Object.keys(b.data.attempts)[0]];
    expect(parseBackup(JSON.stringify(b))).toMatchObject({ ok: false, error: expect.stringMatching(/missing attempts/) });

    const answered = answerActive(db, runId, (_q, i) => i === 0 ? true : null, at(1));
    const abandoned = abandonExamRun(answered, runId, at(2));
    expect(parseBackup(createBackup(abandoned)).ok).toBe(true);
    const incomplete = JSON.parse(createBackup(abandoned));
    delete incomplete.data.attempts[Object.keys(incomplete.data.attempts)[0]];
    expect(parseBackup(JSON.stringify(incomplete))).toMatchObject({ ok: false, error: expect.stringMatching(/missing attempts/) });
  });

  it("rejects broken session links, step order and multiple active runs", () => {
    const base = activeBackup();
    const runId = Object.keys(base.data.examRuns)[0];
    const cases: ((b: typeof base) => void)[] = [
      (b) => { b.data.examRuns[runId].modules.rw1.sessionId = "missing"; },
      (b) => { b.data.examRuns[runId].steps = ["math1", "rw1"]; },
      (b) => { b.data.examRuns[runId].modules.rw1.slot = "rw2-higher"; },
      (b) => { b.data.examRuns.second = { ...b.data.examRuns[runId], id: "second", modules: {} }; },
      (b) => { b.data.examRuns[runId].abandonedAt = T0.toISOString(); },
    ];
    for (const mutateBackup of cases) {
      const b = structuredClone(base);
      mutateBackup(b);
      expect(parseBackup(JSON.stringify(b)).ok).toBe(false);
    }
    expect(parseBackup(JSON.stringify(base)).ok).toBe(true);
  });
});

describe("P1 incremental import invariants", () => {
  type Pkg = { modules: { slot: string; questions: Record<string, unknown>[] }[] } & Record<string, unknown>;
  const pkg = () => structuredClone(buildDemoExam()) as Pkg;
  const moduleFile = (p: Pkg, slot: string, header: Record<string, unknown> = {}) => {
    const { modules, schemaVersion, kind: _k, ...h } = p;
    void _k;
    return JSON.stringify({ schemaVersion, kind: "ascend.adaptiveModule", exam: { ...h, ...header }, module: modules.find((m) => m.slot === slot) });
  };

  it("rejects duplicate operational content across separately imported modules", () => {
    const p = pkg();
    const db = applyExamImport(emptyDB(), previewExamImport(emptyDB(), moduleFile(p, "math1"), { now: T0 }));
    const m1 = p.modules.find((m) => m.slot === "math1")!;
    const m2 = p.modules.find((m) => m.slot === "math2-lower")!;
    const opIndex = m2.questions.findIndex((q) => !q.pretest);
    const source = m1.questions.find((q) => !q.pretest)!;
    m2.questions[opIndex] = { ...source, id: "renamed-duplicate" };
    const preview = previewExamImport(db, moduleFile(p, "math2-lower"), { now: T0 });
    expect(preview.errors.join("\n")).toMatch(/identical content/);
  });

  it("rejects a module whose header changes the routing configuration", () => {
    const p = pkg();
    const db = applyExamImport(emptyDB(), previewExamImport(emptyDB(), moduleFile(p, "math1"), { now: T0 }));
    const preview = previewExamImport(db, moduleFile(p, "math2-lower", { routing: { method: "theta-cut", thetaCut: 1 } }), { now: T0 });
    expect(preview.ok).toBe(false);
  });

  it.each([
    { source: { name: "Fixture source", type: "manual" } },
    { provenance: { generator: "Fixture generator", license: "New license" } },
    { description: "A different description" },
  ])("rejects changed source metadata or provenance at preview and stale apply (%j)", (changed) => {
    const p = pkg();
    const header = { source: { name: "Fixture source", type: "ai" }, provenance: { generator: "Fixture generator", license: "Fixture license" } };
    const first = previewExamImport(emptyDB(), moduleFile(p, "math1", header), { now: T0 });
    const db = applyExamImport(emptyDB(), first);
    const conflicting = moduleFile(p, "math2-lower", { ...header, ...changed });
    expect(previewExamImport(db, conflicting, { now: T0 })).toMatchObject({ ok: false, errors: [expect.stringMatching(/must repeat the same "exam" header/)] });
    const stale = previewExamImport(emptyDB(), conflicting, { now: T0 });
    expect(stale.ok).toBe(true);
    expect(() => applyExamImport(db, stale)).toThrow(/header does not match/);
    const equivalent = { ...header, provenance: { license: header.provenance.license, generator: header.provenance.generator } };
    expect(previewExamImport(db, moduleFile(p, "math2-lower", equivalent), { now: T0 }).ok).toBe(true);
  });

  it("re-validates the assembled exam when applying", () => {
    const p = pkg();
    const m1 = p.modules.find((m) => m.slot === "math1")!;
    const m2 = p.modules.find((m) => m.slot === "math2-lower")!;
    const opIndex = m2.questions.findIndex((q) => !q.pretest);
    m2.questions[opIndex] = { ...m1.questions.find((q) => !q.pretest)!, id: "renamed-duplicate" };
    // Preview both against an empty DB (stale previews), then apply in sequence.
    const first = previewExamImport(emptyDB(), moduleFile(p, "math1"), { now: T0 });
    const second = previewExamImport(emptyDB(), moduleFile(p, "math2-lower"), { now: T0 });
    const db = applyExamImport(emptyDB(), first);
    expect(() => applyExamImport(db, second)).toThrow();
  });

  it("warns when the module 2 forms do not bracket module 1", () => {
    const p = pkg();
    for (const q of p.modules.find((m) => m.slot === "math2-lower")!.questions) if (!q.pretest) q.difficulty = q.difficulty === "easy" ? "hard" : q.difficulty;
    const preview = previewExamImport(emptyDB(), JSON.stringify(p), { now: T0 });
    expect(preview.warnings.join("\n")).toMatch(/lower-difficulty module 2 is not easier than module 1/);
  });
});

describe("P1 practice-set visibility", () => {
  it("keeps a practice set's question visible after an adaptive module reuses it", () => {
    const p = structuredClone(buildDemoExam()) as { modules: { slot: string; questions: Record<string, unknown>[] }[] } & Record<string, unknown>;
    const q = p.modules[0].questions[3];
    const set = makeSetJson({ id: "shared-set" }, [q]);
    const withSet = applyPracticeSetImport(emptyDB(), previewPracticeSetImport(emptyDB(), set));
    const preview = previewExamImport(withSet, JSON.stringify(p), { now: T0 });
    expect(preview.ok).toBe(true);
    expect(preview.warnings.join("\n")).toMatch(/already in practice set/);
    const db = applyExamImport(withSet, preview);
    expect(isExamOnly(db.questions[q.id as string])).toBe(false);
    expect(isExamOnly(db.questions[p.modules[0].questions[4].id as string])).toBe(true);
  });
});

describe("P2 original completion estimate", () => {
  it("does not change when an invalidation is later restored", () => {
    const base = dbWithExam();
    const exam = base.adaptiveExams[DEMO_EXAM_ID];
    const target = exam.modules.math1!.items.find((i) => !i.pretest)!.questionId;
    const invalid = invalidateQuestion(base, target, "Before the test", T0);
    const { db, runId } = takeRun(invalid, { math1: (_q, i) => i % 2 === 0, math2: (_q, i) => i % 3 === 0 }, "math");
    const run = db.examRuns[runId];
    const original = scoreRun(db, run, { original: true });
    const restored = restoreQuestion(db, target);
    expect(scoreRun(restored, run, { original: true })).toEqual(original);
    expect(scoreRun(restored, run)!.sections.math).not.toEqual(original!.sections.math);
  });
});

describe("P2 spreadsheet export", () => {
  it("neutralizes formula-leading text and keeps numeric columns typed", () => {
    const base = dbWithExam();
    const exam = base.adaptiveExams[DEMO_EXAM_ID];
    const renamed = { ...base, adaptiveExams: { "=1+1": { ...exam, id: "=1+1" } } };
    const s = startExamRun(renamed, { examId: "=1+1", scope: "math", mode: "untimed", now: T0 });
    let d = submitExamModule(s.db, s.runId, { stage: "math1", now: at(1) });
    d = submitExamModule(d, s.runId, { stage: "math2", now: at(2) });
    const csv = responseMatrixCsv(d);
    expect(csv).not.toMatch(/(^|,)=1\+1/m);
    expect(csv).toMatch(/'=1\+1/);
    expect(csv).toMatch(/,-1\.25,/);
  });
});

describe("P1 conflicting saves: recovery export and resume", () => {
  afterEach(() => __resetStore());

  it("exports only responses and timing during an active run", () => {
    const { db } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "full", mode: "strict", now: T0 });
    const text = recoveryExport(db);
    const higher = db.adaptiveExams[DEMO_EXAM_ID].modules["rw2-higher"]!.items[0].questionId;
    expect(text).not.toContain(db.questions[higher].prompt);
    expect(text).not.toContain("correctAnswer");
    expect(JSON.parse(text)).toMatchObject({ kind: "ascend.unsavedResponses" });
    expect(recoveryExport(dbWithExam())).toContain("correctAnswer");
  });

  it("redacts recovery after a failed abandonment and preserves the unsaved response", async () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "untimed", now: T0 });
    const memory = createMemoryAdapter(db as unknown as Record<string, unknown>);
    await initStore({
      load: () => memory.load(),
      update: (change) => memory.update((snapshot) => {
        const write = change(snapshot);
        if (write) throw new Error("write rejected");
        return null;
      }),
    });
    const sid = moduleSessionId(runId, "math1");
    const qid = db.sessions[sid].questionIds[0];
    mutate((d) => {
      const s = updateResponse(d.sessions[sid], qid, { answer: "B" }, at(1).getTime());
      return abandonExamRun({ ...d, sessions: { ...d.sessions, [sid]: s } }, runId, at(2));
    });
    expect(await flush()).toBe(false);
    expect(findActiveRun(getDB()!)).toBeUndefined();
    const download = await getRecoveryDownload();
    expect(download.name).toBe("ascend-unsaved-responses.json");
    expect(download.text).not.toContain("correctAnswer");
    expect(JSON.parse(download.text)).toMatchObject({
      kind: "ascend.unsavedResponses", runId, sessions: [{ sessionId: sid, responses: { [qid]: { answer: "B" } } }],
    });
  });

  it("lets a losing tab resume from the committed state", async () => {
    const adapter = createMemoryAdapter();
    await initStore(adapter);
    mutate(() => dbWithExam());
    expect(await flush()).toBe(true);
    // Another tab edits the same record directly in storage.
    await adapter.update(({ data }) => ({ db: { ...(data as unknown as DB), settings: { ...(data as unknown as DB).settings, dailyStudyMinutes: 33 } }, keys: ["settings"] }));
    mutate((d) => ({ ...d, settings: { ...d.settings, dailyStudyMinutes: 44 } }));
    expect(await flush()).toBe(false);
    await discardUnsaved();
    expect(getDB()!.settings.dailyStudyMinutes).toBe(33);
    expect(await flush()).toBe(true);
  });
});

describe("P1 single active run across stale writers", () => {
  afterEach(() => __resetStore());

  it("refuses to commit a second active run and adopts the committed one", async () => {
    const adapter = createMemoryAdapter();
    await initStore(adapter);
    mutate(() => dbWithExam());
    expect(await flush()).toBe(true);
    // Tab A commits a run that this tab has not seen yet.
    await adapter.update(({ data }) => ({ db: startExamRun(data as unknown as DB, { examId: DEMO_EXAM_ID, scope: "full", mode: "strict", now: T0 }).db, keys: ["examRuns", "sessions"] }));
    const committedRun = Object.keys((adapter.data as unknown as DB).examRuns)[0];
    // This tab starts its own run from its stale snapshot.
    mutate((d) => startExamRun(d, { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 }).db);
    expect(await flush()).toBe(false);
    const stored = adapter.data as unknown as DB;
    expect(Object.values(stored.examRuns).filter((r) => r.status === "in_progress")).toHaveLength(1);
    expect(findActiveRun(getDB()!)?.id).toBe(committedRun);
  });

  it("commits an unrelated pending settings edit while dropping only the competing start", async () => {
    const memory = createMemoryAdapter(dbWithExam() as unknown as Record<string, unknown>);
    let rejectWrite = false;
    await initStore({
      load: () => memory.load(),
      update: (change) => rejectWrite ? Promise.reject(new Error("write rejected")) : memory.update(change),
    });
    rejectWrite = true;
    mutate((d) => ({ ...d, settings: { ...d.settings, dailyStudyMinutes: 42 } }));
    expect(await flush()).toBe(false);
    const winner = startExamRun(memory.data as unknown as DB, { examId: DEMO_EXAM_ID, scope: "full", mode: "untimed", now: T0 });
    await memory.update(() => ({ db: winner.db, keys: ["examRuns", "sessions"] }));
    const loser = startExamRun(getDB()!, { examId: DEMO_EXAM_ID, scope: "math", mode: "untimed", now: T0 });
    mutate(() => loser.db);
    rejectWrite = false;
    expect(await flush()).toBe(false);
    const saved = (await memory.load()).data as unknown as DB;
    expect(Object.keys(saved.examRuns)).toEqual([winner.runId]);
    expect(Object.keys(saved.sessions)).toEqual([moduleSessionId(winner.runId, "rw1")]);
    expect(saved.settings.dailyStudyMinutes).toBe(42);
    expect(getDB()!.settings.dailyStudyMinutes).toBe(42);
    expect(findActiveRun(getDB()!)?.id).toBe(winner.runId);
  });
});

describe("P2 failed persistence then retry", () => {
  afterEach(() => __resetStore());

  it("commits the pending completion on retry", async () => {
    const memory = createMemoryAdapter();
    let fail = false;
    const adapter: StorageAdapter = {
      load: () => memory.load(),
      update: (change) => (fail ? ((fail = false), Promise.reject(new Error("disk full"))) : memory.update(change)),
    };
    await initStore(adapter);
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "math", mode: "untimed", now: T0 });
    mutate(() => submitExamModule(db, runId, { stage: "math1", now: at(1) }));
    expect(await flush()).toBe(true);
    fail = true;
    mutate((d) => submitExamModule(d, runId, { stage: "math2", now: at(2) }));
    expect(await flush()).toBe(false);
    expect(await flush()).toBe(true);
    expect((memory.data as unknown as DB).examRuns[runId].status).toBe("completed");
  });
});
