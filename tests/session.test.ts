import { describe, expect, it } from "vitest";
import {
  addAttemptToMistakes,
  attemptId,
  correctAnswerKey,
  invalidateQuestion,
  isTimeUp,
  examElapsedMs,
  goTo,
  manualGrade,
  remainingMs,
  sessionFromSet,
  submitSession,
  submitExpiredSessions,
  tick,
  updateResponse,
  MAX_TICK_MS,
} from "@/lib/session";
import { computeStats, eligibleAttempts, statsBy } from "@/lib/mastery";
import type { DB, Session } from "@/lib/types";
import { dbWithSet } from "./helpers";
import { applyTutorReview } from "@/lib/tutor";

function start(db: DB, timed = true): { db: DB; s: Session } {
  const s = sessionFromSet(db.sets.set1, timed);
  return { db: { ...db, sessions: { ...db.sessions, [s.id]: s } }, s };
}

function answer(db: DB, sid: string, answers: Record<string, string | null>, conf?: "confident" | "unsure" | "guessed"): DB {
  let s = db.sessions[sid];
  for (const [qid, a] of Object.entries(answers)) s = updateResponse(s, qid, { answer: a, confidence: conf ?? "confident" });
  return { ...db, sessions: { ...db.sessions, [sid]: s } };
}

describe("timer", () => {
  it("accumulates active time per question and discards long gaps", () => {
    const { s } = start(dbWithSet());
    let t = tick(s, 1000);
    t = tick(t, 60_000); // e.g. laptop sleep
    expect(tick(t, MAX_TICK_MS + 1)).toBe(t);
    expect(t.elapsedMs).toBe(1000);
    expect(t.responses.q1.timeMs).toBe(1000);
  });
  it("never exceeds the time limit and reports time up", () => {
    const { s } = start(dbWithSet());
    let t = { ...s, elapsedMs: s.timeLimitMs! - 2000 };
    t = tick(t, 5000, s.deadlineAt! + 3000);
    expect(t.elapsedMs).toBe(s.timeLimitMs);
    expect(remainingMs(t, s.deadlineAt!)).toBe(0);
    expect(isTimeUp(t, s.deadlineAt!)).toBe(true);
  });
  it("untimed sessions have no limit", () => {
    const { s } = start(dbWithSet(), false);
    expect(s.timeLimitMs).toBeNull();
    expect(isTimeUp(tick(s, 5000))).toBe(false);
  });
  it("does not tick submitted sessions", () => {
    const { s } = start(dbWithSet());
    const done = { ...s, status: "submitted" as const };
    expect(tick(done, 1000)).toBe(done);
  });
});

describe("session recovery", () => {
  it("session state round-trips through JSON (persistence) intact", () => {
    const { db, s } = start(dbWithSet());
    let x = answer(db, s.id, { q1: "B" });
    x = { ...x, sessions: { ...x.sessions, [s.id]: tick({ ...x.sessions[s.id], currentIndex: 1 }, 3000) } };
    const restored = JSON.parse(JSON.stringify(x)) as DB;
    const rs = restored.sessions[s.id];
    expect(rs.responses.q1.answer).toBe("B");
    expect(rs.currentIndex).toBe(1);
    expect(rs.elapsedMs).toBe(3000);
    expect(rs.status).toBe("in_progress");
  });
  it("checks the deadline after recovery and prevents late answer changes or navigation", () => {
    const { db, s } = start(dbWithSet());
    const answered = answer(db, s.id, { q1: "B" });
    const restored = JSON.parse(JSON.stringify(answered)) as DB;
    const recovered = restored.sessions[s.id];
    const deadline = s.deadlineAt!;
    expect(remainingMs(recovered, deadline - 1000)).toBe(1000);
    expect(updateResponse(recovered, "q1", { answer: "A" }, deadline)).toBe(recovered);
    expect(goTo(recovered, 1, deadline)).toBe(recovered);
    expect(updateResponse(recovered, "unrelated", { answer: "B" }, deadline - 1)).toBe(recovered);
    const done = submitExpiredSessions(restored, new Date(deadline + 60_000));
    expect(done.sessions[s.id]).toMatchObject({ autoSubmitted: true, submittedAt: new Date(deadline).toISOString(), elapsedMs: 0 });
    expect(examElapsedMs(done.sessions[s.id])).toBe(s.timeLimitMs);
    expect(done.attempts[attemptId(s.id, "q1")]).toMatchObject({ answer: "B", correct: true, timeMs: 0 });
    expect(submitExpiredSessions(done, new Date(deadline + 120_000))).toBe(done);
    expect(submitSession(restored, s.id, { now: new Date(deadline) }).sessions[s.id].autoSubmitted).toBe(true);
  });
});

describe("submission", () => {
  it("grades, records skipped, and creates mistakes", () => {
    const { db, s } = start(dbWithSet());
    const x = submitSession(answer(db, s.id, { q1: "B", q2: "1.2" }), s.id);
    const a1 = x.attempts[attemptId(s.id, "q1")];
    const a2 = x.attempts[attemptId(s.id, "q2")];
    const a3 = x.attempts[attemptId(s.id, "q3")];
    expect(a1.correct).toBe(true);
    expect(a2.correct).toBe(false);
    expect(a3.skipped).toBe(true);
    expect(a3.correct).toBe(false);
    const ms = Object.values(x.mistakes);
    expect(ms.map((m) => [m.questionId, m.reason]).sort()).toEqual([
      ["q2", "incorrect"],
      ["q3", "skipped"],
    ]);
    expect(x.sessions[s.id].status).toBe("submitted");
  });
  it("prevents duplicate submissions", () => {
    const { db, s } = start(dbWithSet());
    const once = submitSession(answer(db, s.id, { q1: "A" }), s.id);
    const twice = submitSession(once, s.id);
    expect(twice).toBe(once);
    expect(Object.keys(twice.attempts)).toHaveLength(3);
    expect(Object.keys(twice.mistakes)).toHaveLength(3);
  });
  it("marks repeat attempts as previously seen", () => {
    let db = dbWithSet();
    const a = start(db);
    db = submitSession(answer(a.db, a.s.id, { q1: "B" }), a.s.id);
    const b = start(db);
    db = submitSession(answer(b.db, b.s.id, { q1: "B" }), b.s.id);
    expect(db.attempts[attemptId(a.s.id, "q1")].previouslySeen).toBe(false);
    expect(db.attempts[attemptId(b.s.id, "q1")].previouslySeen).toBe(true);
  });
  it("resolves a mistake only after a correct non-guessed retest", () => {
    let db = dbWithSet();
    const a = start(db);
    db = submitSession(answer(a.db, a.s.id, { q1: "A", q2: "5/3", q3: "-1/2" }), a.s.id);
    const m = Object.values(db.mistakes)[0];
    expect(m.status).toBe("unreviewed");
    const b = start(db);
    db = submitSession(answer(b.db, b.s.id, { q1: "B" }, "guessed"), b.s.id);
    expect(db.mistakes[m.id].status).not.toBe("resolved");
    const c = start(db);
    db = submitSession(answer(c.db, c.s.id, { q1: "B" }, "confident"), c.s.id);
    expect(db.mistakes[m.id].status).toBe("resolved");
    expect(db.mistakes[m.id].retests).toHaveLength(2);
  });
  it("allows adding correct-but-guessed attempts to the journal", () => {
    const { db, s } = start(dbWithSet());
    let x = submitSession(answer(db, s.id, { q1: "B", q2: "5/3", q3: "-0.5" }, "guessed"), s.id);
    expect(Object.keys(x.mistakes)).toHaveLength(0);
    x = addAttemptToMistakes(x, attemptId(s.id, "q1"));
    const m = Object.values(x.mistakes)[0];
    expect(m.reason).toBe("guessed");
    expect(m.errorType).toBe("guessing");
  });
});

describe("grading corrections", () => {
  it("manual grade preserves original result", () => {
    const { db, s } = start(dbWithSet());
    let x = submitSession(answer(db, s.id, { q1: "A" }), s.id);
    const id = attemptId(s.id, "q1");
    x = manualGrade(x, id, true, "Key was wrong");
    expect(x.attempts[id].correct).toBe(true);
    expect(x.attempts[id].originalCorrect).toBe(false);
    expect(x.attempts[id].regrades).toHaveLength(1);
    expect(x.attempts[id].gradeSource).toBe("manual");
  });
  it("keeps skips incorrect and refuses unusable corrected keys", () => {
    const { db, s } = start(dbWithSet());
    const next = submitSession(db, s.id);
    expect(manualGrade(next, attemptId(s.id, "q1"), true)).toBe(next);
    expect(correctAnswerKey(next, "q1", "Z", "invalid")).toBe(next);
    expect(correctAnswerKey(next, "q2", "1/0", "invalid")).toBe(next);
  });
  it("lets the user correct a key by removing an erroneous alternative", () => {
    const source = dbWithSet();
    source.questions.q1 = { ...source.questions.q1, acceptedAnswers: ["C"] };
    const { db, s } = start(source);
    const submitted = submitSession(answer(db, s.id, { q1: "C" }), s.id);
    const corrected = correctAnswerKey(submitted, "q1", "B", "C was mistakenly accepted");
    const id = attemptId(s.id, "q1");
    expect(corrected.attempts[id]).toMatchObject({ correct: false, originalCorrect: true });
    expect(corrected.questions.q1.acceptedAnswers).toEqual(["C"]);
    expect(correctAnswerKey(corrected, "q1", "B", "Repeat correction")).toBe(corrected);
  });
  it("keeps the mistake review open after a hinted retest and reopens it after a grade correction", () => {
    const a = start(dbWithSet());
    const wrong = submitSession(answer(a.db, a.s.id, { q1: "A" }), a.s.id);
    const b = start(wrong);
    const hinted = { ...b.s, responses: { ...b.s.responses, q1: { ...b.s.responses.q1, answer: "B", revealed: true } } };
    const afterHint = submitSession({ ...b.db, sessions: { ...b.db.sessions, [b.s.id]: hinted } }, b.s.id);
    const getMistake = (db: DB) => Object.values(db.mistakes).find((m) => m.questionId === "q1");
    expect(getMistake(afterHint)?.status).toBe("unreviewed");
    const c = start(afterHint);
    const fixed = submitSession(answer(c.db, c.s.id, { q1: "B" }), c.s.id);
    expect(getMistake(fixed)?.status).toBe("resolved");
    const regraded = manualGrade(fixed, attemptId(c.s.id, "q1"), false);
    expect(getMistake(regraded)?.status).toBe("learning");
    expect(getMistake(regraded)?.retests.at(-1)?.correct).toBe(false);
  });
  it("answer key correction regrades all attempts and keeps history", () => {
    const { db, s } = start(dbWithSet());
    let x = submitSession(answer(db, s.id, { q1: "C" }), s.id);
    const id = attemptId(s.id, "q1");
    expect(x.attempts[id].correct).toBe(false);
    x = correctAnswerKey(x, "q1", "c", "AI key error");
    expect(x.questions.q1.correctAnswer).toBe("B"); // original preserved
    expect(x.questions.q1.keyCorrections?.[0]).toMatchObject({ previous: "B", next: "C" });
    expect(x.attempts[id].correct).toBe(true);
    expect(x.attempts[id].originalCorrect).toBe(false);
    const m = Object.values(x.mistakes).find((mm) => mm.questionId === "q1");
    expect(m?.status).toBe("resolved");
  });
  it("tutor review applies grades to ungraded attempts", () => {
    const db0 = dbWithSet();
    const db1 = { ...db0, questions: { ...db0.questions, q1: { ...db0.questions.q1, correctAnswer: null } } };
    const { db, s } = start(db1);
    let x = submitSession(answer(db, s.id, { q1: "A" }), s.id);
    expect(x.attempts[attemptId(s.id, "q1")].correct).toBeNull();
    const res = applyTutorReview(
      x,
      JSON.stringify({ schemaVersion: 1, kind: "ascend.tutorReview", sessionId: s.id, grades: [{ questionId: "q1", correct: false, errorType: "sign_error" }] }),
    );
    expect(res.ok).toBe(true);
    x = res.db!;
    expect(x.attempts[attemptId(s.id, "q1")].correct).toBe(false);
    expect(x.attempts[attemptId(s.id, "q1")].gradeSource).toBe("tutor");
    expect(Object.values(x.mistakes).find((m) => m.questionId === "q1")?.errorType).toBe("sign_error");
  });
});

describe("invalid questions", () => {
  it("are excluded from mastery and resolve their mistakes", () => {
    const { db, s } = start(dbWithSet());
    let x = submitSession(answer(db, s.id, { q1: "A", q2: "5/3", q3: "-1/2" }), s.id);
    expect(eligibleAttempts(x)).toHaveLength(3);
    x = invalidateQuestion(x, "q1", "Two correct answers");
    expect(eligibleAttempts(x)).toHaveLength(2);
    const m = Object.values(x.mistakes).find((mm) => mm.questionId === "q1");
    expect(m?.status).toBe("resolved");
    expect(m?.errorType).toBe("invalid_question");
    // Attempt history preserved
    expect(x.attempts[attemptId(s.id, "q1")]).toBeDefined();
  });
});

describe("mastery", () => {
  const q = (difficulty: "easy" | "medium" | "hard", id: string) =>
    ({ id, difficulty, section: "math", domainId: "d", skillId: "s", sourceType: "ai" }) as never;
  const att = (correct: boolean, opts: Partial<{ conf: "confident" | "guessed" | "unsure"; seen: boolean; hint: boolean; at: string }> = {}) =>
    ({
      correct,
      confidence: opts.conf ?? "confident",
      previouslySeen: opts.seen ?? false,
      hintsUsed: opts.hint ?? false,
      timeMs: 60000,
      createdAt: opts.at ?? new Date().toISOString(),
    }) as never;

  it("is not assessed with too little evidence", () => {
    expect(computeStats([{ a: att(true), q: q("medium", "1") }]).state).toBe("not_assessed");
  });
  it("is weak with low accuracy", () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ a: att(i === 0), q: q("medium", String(i)) }));
    expect(computeStats(items).state).toBe("weak");
  });
  it("does not let correct guesses increase mastery", () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ a: att(true, { conf: "guessed" }), q: q("medium", String(i)) }));
    const st = computeStats(items);
    expect(st.weightedAccuracy).toBe(0);
    expect(st.state).toBe("weak");
  });
  it("memorized repeats give less evidence than new questions", () => {
    const repeats = Array.from({ length: 8 }, () => ({ a: att(true, { seen: true }), q: q("medium", "same") }));
    const st = computeStats(repeats);
    expect(st.evidence).toBe(2);
    expect(st.state).toBe("not_assessed");
  });
  it("reaches mastered only with enough independent medium/hard success", () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ a: att(true), q: q(i % 2 ? "hard" : "medium", String(i)) }));
    expect(computeStats(items).state).toBe("mastered");
    const easyOnly = Array.from({ length: 7 }, (_, i) => ({ a: att(true), q: q("easy", String(i)) }));
    expect(computeStats(easyOnly).state).toBe("learning");
  });
  it("flags stale mastery as needs review", () => {
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const items = Array.from({ length: 7 }, (_, i) => ({ a: att(true, { at: old }), q: q("hard", String(i)) }));
    expect(computeStats(items).state).toBe("needs_review");
  });
  it("statsBy groups by skill using real attempts", () => {
    const { db, s } = start(dbWithSet());
    const x = submitSession(answer(db, s.id, { q1: "B", q2: "5/3", q3: "0" }), s.id);
    const by = statsBy(x, "skill");
    expect(by["math.algebra.linear-functions"].attempts).toBe(2);
    expect(by["math.algebra.systems-of-two-linear-equations"].correct).toBe(0);
  });
});
