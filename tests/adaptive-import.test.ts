import { describe, expect, it } from "vitest";
import { createBackup, DB_SCHEMA_VERSION, emptyDB, migrate, parseBackup, seedDB } from "@/lib/db";
import { buildDemoExam } from "@/lib/exam-demo";
import { applyExamImport, previewExamImport } from "@/lib/exam-import";
import { simulatedResults } from "@/lib/exam-report";
import { availableScopes } from "@/lib/exam";
import { runPosition, startExamRun, submitExamModule } from "@/lib/exam-run";
import { buildExamGenerationPrompt, buildModuleGenerationPrompt } from "@/lib/exam-prompts";
import { applyPracticeSetImport, previewPracticeSetImport } from "@/lib/importer";
import { submitSession, sessionFromSet } from "@/lib/session";
import type { DB } from "@/lib/types";
import { all, answerActive, at, dbWithExam, DEMO_EXAM_ID, examJson, T0 } from "./adaptive-helpers";
import { makeSetJson } from "./helpers";

type Pkg = { modules: { id: string; slot: string; questions: Record<string, unknown>[] }[] } & Record<string, unknown>;

const errorsOf = (json: string, db: DB = emptyDB()) => previewExamImport(db, json, { now: T0 }).errors.join("\n");

function moduleFile(pkg: Pkg, slot: string): string {
  const { modules, schemaVersion, kind: _k, ...header } = pkg;
  void _k;
  return JSON.stringify({ schemaVersion, kind: "ascend.adaptiveModule", exam: header, module: modules.find((m) => m.slot === slot) });
}

describe("adaptive exam import validation", () => {
  it("accepts a complete original package and previews its structure", () => {
    const p = previewExamImport(emptyDB(), examJson(), { now: T0 });
    expect(p.ok).toBe(true);
    expect(p.errors).toEqual([]);
    expect(p.questions).toHaveLength(147);
    expect(p.missingSlots).toEqual([]);
    expect(p.modules.map((m) => [m.slot, m.count, m.pretest])).toEqual([
      ["rw1", 27, 2], ["rw2-lower", 27, 2], ["rw2-higher", 27, 2], ["math1", 22, 2], ["math2-lower", 22, 2], ["math2-higher", 22, 2],
    ]);
    expect(p.routes).toHaveLength(4);
  });

  it("rejects wrong module sizes, pretest counts, missing keys, formats and duplicates", () => {
    const cases: [string, (pkg: Pkg) => void, RegExp][] = [
      ["size", (p) => p.modules[0].questions.pop(), /exactly 27 questions/],
      ["pretest", (p) => { p.modules[3].questions.forEach((q) => { q.pretest = false; }); }, /exactly 2 questions must be designated/],
      ["key", (p) => { delete p.modules[1].questions[4].correctAnswer; }, /answer key is required/],
      ["rw-spr", (p) => { Object.assign(p.modules[0].questions[3], { type: "spr", options: undefined, correctAnswer: "4" }); }, /must be multiple choice/],
      ["options", (p) => { (p.modules[4].questions[0].options as string[] | undefined)?.pop(); p.modules[4].questions[0].type = "mcq"; }, /exactly 4 options|Answer key must match/],
      ["dup-id", (p) => { p.modules[2].questions[5].id = p.modules[0].questions[5].id; }, /used more than once/],
      ["dup-content", (p) => { p.modules[2].questions[6] = { ...p.modules[0].questions[6], id: "copy-1", pretest: p.modules[2].questions[6].pretest }; }, /identical content/],
      ["section", (p) => { p.modules[3].questions[2].section = "rw"; }, /does not match module section|unknown skill/],
      ["slot", (p) => { p.modules[5].slot = "math2-lower"; }, /more than once/],
      ["calibrated", (p) => { p.modules[3].questions[0].irt = { a: 1, b: 0, c: 0.2, source: "calibrated" }; }, /calibrated parameters need a "note"/],
      ["harder", (p) => { p.modules[5].questions.forEach((q) => { q.difficulty = q.difficulty === "hard" ? "easy" : q.difficulty; }); }, /clearly harder/],
      ["single-level", (p) => { p.modules[1].questions.forEach((q) => { q.difficulty = "easy"; }); }, /single difficulty level/],
    ];
    for (const [name, mutate, pattern] of cases) expect(errorsOf(examJson(mutate)), name).toMatch(pattern);
    expect(errorsOf("{nope")).toMatch(/Invalid JSON/);
    expect(errorsOf(JSON.stringify({ kind: "something" }))).toMatch(/kind must be/);
    expect(errorsOf(makeSetJson())).toMatch(/looks like a practice set/);
  });

  it("warns about distribution, ordering and pretest placement without blocking", () => {
    const p = previewExamImport(emptyDB(), examJson((pkg) => {
      const m = pkg.modules[0].questions;
      [m[0], m[20]] = [m[20], m[0]];
      const math = pkg.modules[3].questions;
      const pre = math.findIndex((q) => q.pretest);
      math[pre].pretest = false;
      math[0].pretest = true;
    }), { now: T0 });
    expect(p.ok).toBe(true);
    expect(p.warnings.join("\n")).toMatch(/official domain order/);
    expect(p.warnings.join("\n")).toMatch(/first or last two positions/);
  });

  it("imports atomically and never overwrites", () => {
    const db = emptyDB();
    const bad = previewExamImport(db, examJson((p) => { p.modules[0].questions.pop(); }));
    expect(() => applyExamImport(db, bad)).toThrow();
    const good = previewExamImport(db, examJson(), { now: T0 });
    const once = applyExamImport(db, good);
    expect(Object.keys(once.questions)).toHaveLength(147);
    expect(() => applyExamImport(once, good)).toThrow(/already exists/);
    expect(previewExamImport(once, examJson()).errors.join("\n")).toMatch(/already imported/);
  });

  it("assembles a draft module by module and refuses to start it until complete", () => {
    const pkg = structuredClone(buildDemoExam()) as Pkg;
    let db = emptyDB();
    for (const slot of ["rw1", "rw2-lower", "rw2-higher", "math1", "math2-lower"]) {
      const p = previewExamImport(db, moduleFile(pkg, slot), { now: T0 });
      expect(p.errors, slot).toEqual([]);
      db = applyExamImport(db, p);
    }
    const exam = db.adaptiveExams[DEMO_EXAM_ID];
    expect(availableScopes(exam)).toEqual(["rw"]);
    expect(() => startExamRun(db, { examId: DEMO_EXAM_ID, scope: "full", mode: "strict", now: T0 })).toThrow(/incomplete/);
    expect(() => startExamRun(db, { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 })).toThrow(/incomplete/);
    const mismatch = JSON.parse(moduleFile(pkg, "math2-higher"));
    mismatch.exam.title = "Another title";
    expect(errorsOf(JSON.stringify(mismatch), db)).toMatch(/different title/);
    db = applyExamImport(db, previewExamImport(db, moduleFile(pkg, "math2-higher"), { now: T0 }));
    expect(availableScopes(db.adaptiveExams[DEMO_EXAM_ID])).toEqual(["full", "rw", "math"]);
  });

  it("lets the two module 2 forms share their pretest questions", () => {
    const p = previewExamImport(emptyDB(), examJson((pkg) => {
      const lower = pkg.modules[4].questions;
      const higher = pkg.modules[5].questions;
      const li = lower.findIndex((q) => q.pretest);
      const hi = higher.findIndex((q) => q.pretest);
      higher[hi] = structuredClone(lower[li]);
    }), { now: T0 });
    expect(p.errors).toEqual([]);
    expect(p.questions).toHaveLength(146);
  });

  it("keeps practice-set imports working unchanged", () => {
    const db = applyExamImport(emptyDB(), previewExamImport(emptyDB(), examJson(), { now: T0 }));
    const p = previewPracticeSetImport(db, makeSetJson());
    expect(p.ok).toBe(true);
    const next = applyPracticeSetImport(db, p);
    expect(next.sets.set1.questionIds).toEqual(["q1", "q2", "q3"]);
    expect(next.questions.q1.examIds).toBeUndefined();
  });

  it("builds generation prompts for full tests and single modules", () => {
    expect(buildExamGenerationPrompt()).toMatch(/ascend\.adaptiveExam[\s\S]*147 questions/);
    const m = buildModuleGenerationPrompt("math2-higher");
    expect(m).toMatch(/ascend\.adaptiveModule/);
    expect(m).toMatch(/Exactly 22 questions: 20 scored and 2/);
    expect(m).toMatch(/ORIGINAL/);
  });
});

describe("migration and backup", () => {
  it("migrates schema 2 data to 3 without touching existing records", () => {
    const old = seedDB() as unknown as Record<string, unknown>;
    const base = dbWithSetAndSession();
    const v2: Record<string, unknown> = { ...base, ...old, sets: base.sets, questions: base.questions, sessions: base.sessions, attempts: base.attempts, mistakes: base.mistakes, schemaVersion: 2 };
    delete v2.adaptiveExams;
    delete v2.examRuns;
    const migrated = migrate(structuredClone(v2));
    expect(migrated.schemaVersion).toBe(DB_SCHEMA_VERSION);
    expect(DB_SCHEMA_VERSION).toBe(3);
    expect(migrated.adaptiveExams).toEqual({});
    expect(migrated.examRuns).toEqual({});
    for (const key of ["sets", "questions", "sessions", "attempts", "mistakes", "exams", "learningNotes", "historical"] as const)
      expect(migrated[key], key).toEqual(v2[key]);
  });

  it("round-trips a backup containing an adaptive exam and a run", () => {
    const { db, runId } = startExamRun(dbWithExam(), { examId: DEMO_EXAM_ID, scope: "full", mode: "strict", now: T0 });
    const submitted = submitExamModule(answerActive(db, runId, all(true), at(3)), runId, { stage: "rw1", now: at(3) });
    const restored = parseBackup(createBackup(submitted));
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.db.examRuns[runId]).toEqual(submitted.examRuns[runId]);
    expect(runPosition(restored.db, restored.db.examRuns[runId])).toMatchObject({ kind: "module", stage: "rw2" });
    expect(restored.summary.adaptiveExams).toBe(1);
  });
});

describe("exam history integration", () => {
  it("lists completed simulations separately and leaves official records untouched", () => {
    const started = startExamRun(dbWithExam({}, seedDB()), { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 });
    const runId = started.runId;
    let db = started.db;
    db = submitExamModule(answerActive(db, runId, all(true), at(5)), runId, { stage: "math1", now: at(5) });
    db = submitExamModule(answerActive(db, runId, all(true), at(10)), runId, { stage: "math2", now: at(10) });
    const rows = simulatedResults(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ runId, scope: "math", math: 800, rw: null, total: null });
    expect(db.exams).toEqual(seedDB().exams);
    const demo = dbWithExam({ sample: true });
    const s = startExamRun(demo, { examId: DEMO_EXAM_ID, scope: "math", mode: "strict", now: T0 });
    let d = submitExamModule(s.db, s.runId, { stage: "math1", now: at(1) });
    d = submitExamModule(d, s.runId, { stage: "math2", now: at(2) });
    expect(d.examRuns[s.runId].status).toBe("completed");
    expect(simulatedResults(d)).toEqual([]);
  });
});

function dbWithSetAndSession(): DB {
  const db = emptyDB();
  const p = previewPracticeSetImport(db, makeSetJson());
  const withSet = applyPracticeSetImport(db, p);
  const s = sessionFromSet(withSet.sets.set1, true);
  return submitSession({ ...withSet, sessions: { [s.id]: s } }, s.id, { now: T0 });
}
