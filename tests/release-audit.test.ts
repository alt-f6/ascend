import { describe, expect, it } from "vitest";
import { daily, errorDistribution, filterAttempts, groupAccuracy, mistakeCounts, todayStats, totals } from "@/lib/analytics";
import { applyPracticeSetImport, previewPracticeSetImport } from "@/lib/importer";
import { keyFor, statsBy } from "@/lib/mastery";
import { attemptId, createSession, invalidateQuestion, sessionAttempts, submitSession, updateResponse } from "@/lib/session";
import { applyTutorReview, buildTutorReport } from "@/lib/tutor";
import type { DB } from "@/lib/types";
import { dbWithSet, makeSetJson } from "./helpers";

const NOW = new Date("2026-11-25T10:00:00Z");

function practice(db: DB, questionIds: string[], responses: Record<string, string>, now = NOW, setId: string | null = null) {
  const s = createSession({
    title: "Audit set", questionIds, mode: "diagnostic", kind: "set", setId,
    timeLimitMinutes: 10, timed: true, now,
  });
  const session = Object.entries(responses).reduce((cur, [id, answer]) =>
    updateResponse(cur, id, { answer, timeMs: 60_000 }, now.getTime()), s);
  return { id: s.id, db: { ...db, sessions: { ...db.sessions, [s.id]: session } } };
}

function review(sessionId: string, grades: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return JSON.stringify({ schemaVersion: 1, kind: "ascend.tutorReview", sessionId, grades, ...extra });
}

describe("study statistics", () => {
  it("uses one outcome per attempt and excludes demo and invalid questions consistently", () => {
    const source = dbWithSet();
    const template = source.questions.q1;
    source.questions = {
      ...source.questions,
      wrong: { ...template, id: "wrong", prompt: "Another question" },
      skipped: { ...template, id: "skipped", prompt: "Skip this" },
      ungraded: { ...template, id: "ungraded", prompt: "No key", correctAnswer: null },
      invalid: { ...template, id: "invalid", prompt: "Invalid question" },
      demo: { ...template, id: "demo", prompt: "Demo question", sourceType: "sample" },
    };
    const s = practice(source, ["q1", "q1", "q2", "q3", "wrong", "skipped", "ungraded", "invalid", "demo"], {
      q1: "B", q2: "1.667", q3: "-.5", wrong: "A", ungraded: "A", invalid: "A", demo: "B",
    });
    let db = submitSession(s.db, s.id, { now: NOW });
    db = invalidateQuestion(db, "invalid", "Flawed item", NOW);
    expect(sessionAttempts(db, s.id)).toHaveLength(8);
    expect(totals(db)).toEqual({ correct: 3, incorrect: 1, skipped: 1, ungraded: 1, invalidated: 1, total: 6, graded: 5 });
    expect(todayStats(db, NOW)).toEqual({ questions: 6, timeMs: 300_000 });
    const items = filterAttempts(db);
    expect(items).toHaveLength(5);
    expect(groupAccuracy(items, ({ q }) => q.section)).toMatchObject([{ key: "math", n: 5, correct: 3, accuracy: 0.6 }]);
    expect(groupAccuracy(items, ({ q }) => q.domainId)).toMatchObject([{ key: "math.algebra", n: 5, correct: 3, accuracy: 0.6 }]);
    expect(statsBy(db, "skill")[template.skillId]).toMatchObject({ attempts: 4, correct: 2, rawAccuracy: 0.5 });
    expect(statsBy(db, "subskill")[keyFor("subskill", template)]).toMatchObject({ attempts: 3, correct: 1 });
    expect(daily(filterAttempts(db, {}, true))).toMatchObject([{ questions: 6, graded: 5, correct: 3, accuracy: 0.6, minutes: 5 }]);
    expect(errorDistribution(db)).toEqual([{ type: "unclassified", n: 2 }]);
    expect(mistakeCounts(db).total).toBe(2);
  });

  it("excludes a historic demo session even if its question ID was shared with real material", () => {
    const source = dbWithSet();
    source.sets.demo = { ...source.sets.set1, id: "demo", sourceType: "sample" };
    const s = practice(source, ["q1"], { q1: "A" }, NOW, "demo");
    const db = submitSession(s.db, s.id, { now: NOW });
    expect(totals(db).total).toBe(0);
    expect(filterAttempts(db)).toEqual([]);
    expect(todayStats(db, NOW).questions).toBe(0);
    expect(mistakeCounts(db).total).toBe(0);
    const previous = practice(source, ["q1"], { q1: "A" }, NOW, "set1");
    const old = submitSession(previous.db, previous.id, { now: NOW });
    const legacyMistakes = Object.fromEntries(Object.entries(old.mistakes).map(([id, m]) => [id, { ...m, attemptIds: [attemptId(s.id, "q1")] }]));
    expect(mistakeCounts({ ...db, mistakes: legacyMistakes }).total).toBe(0);
  });

  it("counts a copied question as repeated evidence and does not renew stale mastery with repeats", () => {
    const source = dbWithSet();
    const copy = previewPracticeSetImport(source, makeSetJson({ id: "copy" }), { asCopy: true });
    const withCopy = applyPracticeSetImport(source, copy);
    const first = practice(withCopy, ["q1"], { q1: "B" });
    const graded = submitSession(first.db, first.id, { now: NOW });
    const later = new Date(NOW.getTime() + 1000);
    const duplicate = copy.set!.questionIds[0];
    const second = practice(graded, [duplicate], { [duplicate]: "B" }, later);
    const db = submitSession(second.db, second.id, { now: later });
    const skill = source.questions.q1.skillId;
    expect(statsBy(db, "skill", later)[skill]).toMatchObject({ independentAttempts: 1, evidence: 1.25 });

    const old = new Date(NOW.getTime() - 25 * 86_400_000);
    const distinct = Array.from({ length: 6 }, (_, i) => ({ ...source.questions.q1, id: `new-${i}`, prompt: `New question ${i}` }));
    const many = { ...source, questions: Object.fromEntries(distinct.map((q) => [q.id, q])) };
    const ids = distinct.map((q) => q.id);
    const s = practice(many, ids, Object.fromEntries(ids.map((id) => [id, "B"])), old);
    const oldScores = submitSession(s.db, s.id, { now: old });
    const retest = practice(oldScores, [ids[0]], { [ids[0]]: "B" });
    expect(statsBy(submitSession(retest.db, retest.id, { now: NOW }), "skill", NOW)[skill].state).toBe("needs_review");
  });
});

describe("tutor interoperability", () => {
  it("shares the complete stimulus, choices and grading context only after submission", () => {
    const source = dbWithSet();
    source.questions.q1 = {
      ...source.questions.q1, passage: "Primary passage", secondaryPassage: "Secondary passage",
      table: { caption: "Raw values", headers: ["year"], rows: [["2026"]] },
      graph: { title: "Graph title", xLabel: "Hours", yLabel: "Pages", kind: "line", series: [{ name: "Line", points: [[0, 0], [1, 2]] }] },
      explanation: "Original reasoning", alternativeSolution: "Another solution",
    };
    source.questions.q2 = { ...source.questions.q2, gradingTolerance: 0.01 };
    const s = practice(source, ["q1", "q2"], { q1: "B", q2: "5/3" });
    expect(buildTutorReport(s.db, s.id)).toBe("");
    const report = buildTutorReport(submitSession(s.db, s.id, { now: NOW }), s.id);
    for (const text of ["Primary passage", "Secondary passage", "Raw values", "| 2026 |", "Graph title", "Hours", "[[0,0],[1,2]]",
      "Pick B", "A) one", "B) two", "C) three", "D) four", "Student answer: B", "Answer key: B", "Original reasoning", "Another solution", "0.01"])
      expect(report).toContain(text);
  });

  it("rejects the whole review if any entry, key, attempt or source association is invalid", () => {
    const source = dbWithSet();
    const s = practice(source, ["q1", "q2"], { q1: "A", q2: "2" });
    const db = submitSession(s.db, s.id, { now: NOW });
    const before = JSON.stringify(db);
    for (const bad of [
      [{ questionId: "q3", invalidate: true }],
      [{ questionId: "q2", correctAnswer: "1/0" }],
      [{ questionId: "q1", correct: false }],
      [{ questionId: "q2", correct: false, correctAnswer: "2" }],
    ]) {
      const r = applyTutorReview(db, review(s.id, [{ questionId: "q1", correctAnswer: "A" }, ...bad], {
        summary: "Do not add this", vocabulary: [{ word: "lucid" }],
      }), NOW);
      expect(r).toMatchObject({ ok: false, changes: [] });
      expect(r.db).toBeUndefined();
    }
    expect(applyTutorReview(db, review(s.id, [], { vocabulary: [{ word: "lucid", sourceQuestionId: "q3" }] })).ok).toBe(false);
    const missing = { ...db, attempts: {} };
    expect(applyTutorReview(missing, review(s.id, [{ questionId: "q1", invalidate: true }])).ok).toBe(false);
    expect(JSON.stringify(db)).toBe(before);
  });

  it("changes only the selected attempt for manual tutor grades, and tracks shared key corrections", () => {
    const first = practice(dbWithSet(), ["q1", "q2"], { q1: "A", q2: "2" });
    const firstDone = submitSession(first.db, first.id, { now: NOW });
    const later = new Date(NOW.getTime() + 1000);
    const second = practice(firstDone, ["q1", "q2"], { q1: "A", q2: "2" }, later);
    const db = submitSession(second.db, second.id, { now: later });
    const r = applyTutorReview(db, review(first.id, [{ questionId: "q1", correct: true }, { questionId: "q2", correctAnswer: "2" }]), later);
    expect(r.ok).toBe(true);
    expect(r.db!.attempts[attemptId(first.id, "q1")]).toMatchObject({ correct: true, originalCorrect: false, gradeSource: "tutor", regrades: [{ source: "tutor" }] });
    expect(r.db!.attempts[attemptId(second.id, "q1")]).toBe(db.attempts[attemptId(second.id, "q1")]);
    expect(r.db!.attempts[attemptId(second.id, "q2")]).toMatchObject({ correct: true, originalCorrect: false, gradeSource: "tutor", regrades: [{ source: "tutor" }] });
    expect(r.db!.questions.q2).toMatchObject({ correctAnswer: "5/3", keyCorrections: [{ previous: "5/3", next: "2" }] });
  });
});
