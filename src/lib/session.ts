import { acceptedKeys, effectiveKey, gradeAnswer, validAnswerKey } from "./grading";
import { uid } from "./ids";
import type {
  Attempt,
  Confidence,
  DB,
  GradeSource,
  MistakeEntry,
  PracticeSet,
  Question,
  QuestionResponse,
  Session,
  SessionKind,
  SetMode,
} from "./types";

const DAY = 86_400_000;
/** Gaps longer than this are not evidence of active study. */
export const MAX_TICK_MS = 5_000;

export function emptyResponse(): QuestionResponse {
  return { answer: null, eliminated: [], marked: false, confidence: null, timeMs: 0, flaggedWords: [] };
}

export function createSession(params: {
  title: string;
  questionIds: string[];
  mode: SetMode;
  kind: SessionKind;
  setId: string | null;
  timeLimitMinutes: number | null;
  timed: boolean;
  now?: Date;
}): Session {
  const now = params.now ?? new Date();
  const minutes = params.timeLimitMinutes;
  const timeLimitMs = params.timed && minutes !== null && Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : null;
  const questionIds = [...new Set(params.questionIds)];
  const responses = Object.fromEntries(questionIds.map((id) => [id, emptyResponse()]));
  return {
    id: uid("s"),
    setId: params.setId,
    kind: params.kind,
    title: params.title,
    mode: params.mode,
    questionIds,
    timeLimitMs,
    deadlineAt: timeLimitMs === null ? null : now.getTime() + timeLimitMs,
    status: "in_progress",
    startedAt: now.toISOString(),
    elapsedMs: 0,
    currentIndex: 0,
    responses,
  };
}

export function sessionFromSet(set: PracticeSet, timed: boolean): Session {
  return createSession({
    title: set.title,
    questionIds: set.questionIds,
    mode: set.mode,
    kind: "set",
    setId: set.id,
    timeLimitMinutes: set.timeLimitMinutes,
    timed,
  });
}

/** Exam-like sessions hide labels, answers and explanations until submission. */
export function isExamLike(s: Pick<Session, "mode" | "timeLimitMs">): boolean {
  return s.mode === "diagnostic" || s.mode === "timed" || s.timeLimitMs !== null;
}

export function remainingMs(s: Session, now = Date.now()): number | null {
  if (s.deadlineAt === null) return null;
  const asOf = s.submittedAt ? Date.parse(s.submittedAt) : now;
  return Math.max(0, Math.min(s.timeLimitMs ?? 0, s.deadlineAt - asOf));
}

export function examElapsedMs(s: Session): number | null {
  const remaining = remainingMs(s);
  return s.timeLimitMs === null || remaining === null ? null : s.timeLimitMs - remaining;
}

/** Advance focused study time for the session and the current question. */
export function tick(s: Session, deltaMs: number, now = Date.now()): Session {
  if (s.status !== "in_progress" || !(deltaMs > 0 && deltaMs <= MAX_TICK_MS)) return s;
  const overrun = s.deadlineAt === null ? 0 : Math.max(0, now - s.deadlineAt);
  const limited = Math.min(Math.max(0, deltaMs - overrun), Math.max(0, (s.timeLimitMs ?? Infinity) - s.elapsedMs));
  const qid = s.questionIds[s.currentIndex];
  if (!qid || !(limited > 0)) return s;
  const r = s.responses[qid] ?? emptyResponse();
  return {
    ...s,
    elapsedMs: s.elapsedMs + limited,
    responses: { ...s.responses, [qid]: { ...r, timeMs: r.timeMs + limited } },
  };
}

export function isTimeUp(s: Session, now = Date.now()): boolean {
  return s.status === "in_progress" && remainingMs(s, now) === 0;
}

export function updateResponse(s: Session, qid: string, patch: Partial<QuestionResponse>, now = Date.now()): Session {
  if (s.status !== "in_progress" || isTimeUp(s, now) || !s.questionIds.includes(qid)) return s;
  const r = s.responses[qid] ?? emptyResponse();
  return { ...s, responses: { ...s.responses, [qid]: { ...r, ...patch } } };
}

export function goTo(s: Session, index: number, now = Date.now()): Session {
  if (s.status !== "in_progress" || isTimeUp(s, now) || !Number.isInteger(index) || index < 0 || index >= s.questionIds.length) return s;
  return { ...s, currentIndex: index };
}

// ---------- Submission ----------

function attemptsForQuestion(db: DB, qid: string): Attempt[] {
  return Object.values(db.attempts)
    .filter((a) => a.questionId === qid)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function attemptId(sessionId: string, qid: string): string {
  return `${sessionId}:${qid}`;
}

function nextDayIso(now: Date, days = 1): string {
  return new Date(now.getTime() + days * DAY).toISOString();
}

/** Create/update the mistake entry for an attempt. Returns updated mistakes map. */
export function recordMistakeOutcome(
  mistakes: Record<string, MistakeEntry>,
  q: Question,
  a: Attempt,
  now: Date,
): Record<string, MistakeEntry> {
  if (q.invalidated || q.sourceType === "sample") return mistakes;
  const existing = Object.values(mistakes).find((m) => m.questionId === q.id);
  const iso = now.toISOString();
  const wrong = a.correct === false;
  if (existing) {
    if (existing.attemptIds.includes(a.id)) return mistakes;
    const m: MistakeEntry = { ...existing, attemptIds: [...existing.attemptIds, a.id], updatedAt: iso };
    if (a.correct === true) {
      const independent = a.confidence !== "guessed" && !a.hintsUsed;
      m.retests = [...m.retests, { at: iso, attemptId: a.id, correct: independent, confidence: a.confidence }];
      if (independent && m.status !== "resolved") m.status = "resolved";
    } else if (wrong) {
      m.retests = [...m.retests, { at: iso, attemptId: a.id, correct: false, confidence: a.confidence }];
      m.status = existing.status === "unreviewed" ? "unreviewed" : "learning";
      m.nextReviewAt = nextDayIso(now);
    }
    return { ...mistakes, [m.id]: m };
  }
  if (!wrong) return mistakes;
  const m: MistakeEntry = {
    id: `m:${q.id}`,
    questionId: q.id,
    attemptIds: [a.id],
    reason: a.skipped ? "skipped" : "incorrect",
    errorType: null,
    rootCause: "",
    notes: "",
    status: "unreviewed",
    nextReviewAt: iso,
    createdAt: iso,
    updatedAt: iso,
    retests: [],
  };
  return { ...mistakes, [m.id]: m };
}

/**
 * Grade and persist a session. Idempotent: submitting an already submitted
 * session returns the database unchanged, and attempt ids are deterministic.
 */
/**
 * @param opts.answeredOnly record attempts only for questions with an answer (used when an adaptive
 * test is abandoned: untouched questions are not evidence of anything).
 */
export function submitSession(db: DB, sessionId: string, opts: { now?: Date; auto?: boolean; answeredOnly?: boolean } = {}): DB {
  const s = db.sessions[sessionId];
  if (!s || s.status === "submitted") return db;
  const requestedAt = opts.now ?? new Date();
  const expired = isTimeUp(s, requestedAt.getTime());
  const now = expired && s.deadlineAt !== null ? new Date(s.deadlineAt) : requestedAt;
  const iso = now.toISOString();
  const attempts = { ...db.attempts };
  let mistakes = { ...db.mistakes };
  const demo = s.setId !== null && db.sets[s.setId]?.sourceType === "sample";
  for (const qid of s.questionIds) {
    const q = db.questions[qid];
    if (!q) continue;
    const id = attemptId(s.id, qid);
    if (attempts[id]) continue;
    const r = s.responses[qid] ?? emptyResponse();
    if (opts.answeredOnly && !r.answer?.trim()) continue;
    const g = gradeAnswer(q, r.answer);
    const prior = attemptsForQuestion(db, qid).some((a) => {
      const priorSet = db.sessions[a.sessionId]?.setId;
      return a.sessionId !== s.id && (!priorSet || db.sets[priorSet]?.sourceType !== "sample");
    });
    const source: GradeSource = g.correct === null ? "ungraded" : "auto";
    const a: Attempt = {
      id,
      sessionId: s.id,
      questionId: qid,
      answer: r.answer?.trim() ? r.answer.trim() : null,
      correct: g.correct,
      skipped: g.skipped,
      timeMs: r.timeMs,
      confidence: r.confidence,
      previouslySeen: prior,
      hintsUsed: Boolean(r.revealed),
      mode: s.mode,
      kind: s.kind,
      createdAt: iso,
      gradeSource: source,
    };
    attempts[id] = a;
    if (!demo) mistakes = recordMistakeOutcome(mistakes, q, a, now);
  }
  const session: Session = { ...s, status: "submitted", submittedAt: iso, ...(expired || opts.auto ? { autoSubmitted: true } : {}) };
  return { ...db, attempts, mistakes, sessions: { ...db.sessions, [s.id]: session } };
}

export function submitExpiredSessions(db: DB, now = new Date()): DB {
  const expired = Object.values(db.sessions)
    .filter((s) => isTimeUp(s, now.getTime()))
    .sort((a, b) => a.deadlineAt! - b.deadlineAt!);
  return expired.reduce((next, s) => submitSession(next, s.id, { now }), db);
}

export function attemptCorrectness(a: Attempt): boolean | null {
  return a.skipped ? false : a.correct;
}

export function sessionAttempts(db: DB, sessionId: string): Attempt[] {
  const s = db.sessions[sessionId];
  if (!s) return [];
  return [...new Set(s.questionIds)].map((qid) => db.attempts[attemptId(sessionId, qid)]).filter((a): a is Attempt => Boolean(a));
}

// ---------- Corrections ----------

function regradeAttempt(a: Attempt, to: boolean | null, source: GradeSource, now: Date, note?: string): Attempt {
  if (a.correct === to) return a;
  return {
    ...a,
    originalCorrect: a.originalCorrect !== undefined ? a.originalCorrect : a.correct,
    correct: to,
    gradeSource: source,
    regrades: [...(a.regrades ?? []), { at: now.toISOString(), from: a.correct, to, source, ...(note ? { note } : {}) }],
  };
}

/** After a regrade, ensure mistake entries reflect the new grade. */
function syncMistakeForRegrade(db: DB, a: Attempt, now: Date): Record<string, MistakeEntry> {
  const q = db.questions[a.questionId];
  if (!q || q.invalidated || q.sourceType === "sample") return db.mistakes;
  const existing = Object.values(db.mistakes).find((m) => m.questionId === q.id);
  if (!existing) return recordMistakeOutcome(db.mistakes, q, a, now);
  if (!existing.attemptIds.includes(a.id) && attemptCorrectness(a) !== false) return db.mistakes;
  const attempts = attemptsForQuestion(db, q.id);
  const lastWrong = attempts.findLastIndex((x) => attemptCorrectness(x) === false);
  const fixed = lastWrong >= 0
    ? attempts.slice(lastWrong + 1).some((x) => attemptCorrectness(x) === true && x.confidence !== "guessed" && !x.hintsUsed)
    : existing.reason === "incorrect" || existing.reason === "skipped";
  const status = fixed ? "resolved" : existing.status === "resolved" && lastWrong >= 0 ? "learning" : existing.status;
  const attemptIds = [...new Set([...existing.attemptIds, a.id])];
  const retests = existing.retests.map((r) => r.attemptId === a.id
    ? { ...r, correct: attemptCorrectness(a) === true && a.confidence !== "guessed" && !a.hintsUsed }
    : r);
  return {
    ...db.mistakes,
    [existing.id]: {
      ...existing, status, attemptIds, retests, updatedAt: now.toISOString(),
      nextReviewAt: status === "learning" && existing.status === "resolved" ? nextDayIso(now) : existing.nextReviewAt,
    },
  };
}

export function manualGrade(db: DB, attemptIdValue: string, correct: boolean, note?: string, now = new Date(), source: "manual" | "tutor" = "manual"): DB {
  const a = db.attempts[attemptIdValue];
  if (!a || a.skipped) return db;
  const updated = regradeAttempt(a, correct, source, now, note);
  if (updated === a) return db;
  const next = { ...db, attempts: { ...db.attempts, [a.id]: updated } };
  return { ...next, mistakes: syncMistakeForRegrade(next, updated, now) };
}

/** Correct a question's answer key and regrade every attempt on it (originals preserved). */
export function correctAnswerKey(db: DB, qid: string, newKey: string, note: string, now = new Date(), source: "manual" | "tutor" = "manual"): DB {
  const q = db.questions[qid];
  if (!q) return db;
  const key = validAnswerKey(q, newKey);
  const prevKey = effectiveKey(q);
  if (key === null || (key === prevKey && (source === "tutor" || acceptedKeys(q).length < 2))) return db;
  const updatedQ: Question = {
    ...q,
    keyCorrections: [...(q.keyCorrections ?? []), { at: now.toISOString(), previous: prevKey, next: key, note }],
  };
  let next: DB = { ...db, questions: { ...db.questions, [qid]: updatedQ } };
  for (const a of Object.values(db.attempts).filter((x) => x.questionId === qid)) {
    const g = gradeAnswer(updatedQ, a.answer);
    if (g.correct === a.correct) continue;
    const ra = regradeAttempt(a, g.correct, source, now, `Answer key corrected to ${key}`);
    next = { ...next, attempts: { ...next.attempts, [a.id]: ra } };
    next = { ...next, mistakes: syncMistakeForRegrade(next, ra, now) };
  }
  return next;
}

export function invalidateQuestion(db: DB, qid: string, reason: string, now = new Date()): DB {
  const q = db.questions[qid];
  if (!q) return db;
  const mistakes = { ...db.mistakes };
  for (const m of Object.values(mistakes))
    if (m.questionId === qid)
      mistakes[m.id] = { ...m, errorType: "invalid_question", status: "resolved", updatedAt: now.toISOString() };
  return {
    ...db,
    questions: { ...db.questions, [qid]: { ...q, invalidated: { at: now.toISOString(), reason } } },
    mistakes,
  };
}

export function restoreQuestion(db: DB, qid: string): DB {
  const q = db.questions[qid];
  if (!q?.invalidated) return db;
  const { invalidated: _removed, ...rest } = q;
  void _removed;
  return { ...db, questions: { ...db.questions, [qid]: rest } };
}

/** Add a correct-but-guessed (or any) attempt to the mistake journal manually. */
export function addAttemptToMistakes(db: DB, attemptIdValue: string, now = new Date()): DB {
  const a = db.attempts[attemptIdValue];
  if (!a || db.questions[a.questionId]?.invalidated || db.questions[a.questionId]?.sourceType === "sample") return db;
  if (Object.values(db.mistakes).some((m) => m.questionId === a.questionId)) return db;
  const iso = now.toISOString();
  const m: MistakeEntry = {
    id: uid("m"),
    questionId: a.questionId,
    attemptIds: [a.id],
    reason: a.correct === true ? "guessed" : a.correct === null ? "ungraded" : a.skipped ? "skipped" : "incorrect",
    errorType: a.confidence === "guessed" ? "guessing" : null,
    rootCause: "",
    notes: "",
    status: "unreviewed",
    nextReviewAt: iso,
    createdAt: iso,
    updatedAt: iso,
    retests: [],
  };
  return { ...db, mistakes: { ...db.mistakes, [m.id]: m } };
}

export function setMistakeStatus(db: DB, mistakeId: string, status: "unreviewed" | "learning" | "ready", now = new Date()): DB {
  const m = db.mistakes[mistakeId];
  if (!m) return db;
  // "resolved" is only reachable through a correct, non-guessed retest.
  const nextReviewAt = status === "learning" ? nextDayIso(now) : now.toISOString();
  return {
    ...db,
    mistakes: { ...db.mistakes, [m.id]: { ...m, status, nextReviewAt, updatedAt: now.toISOString() } },
  };
}

export function confidenceLabel(c: Confidence | null): string {
  return c === "confident" ? "Confident" : c === "unsure" ? "Unsure" : c === "guessed" ? "Guessed" : "—";
}
