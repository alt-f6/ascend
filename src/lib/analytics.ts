import { localDate } from "./ids";
import { eligibleAttempts, isDemoAttempt, isStatsEligible } from "./mastery";
import { attemptCorrectness } from "./session";
import { isDue } from "./srs";
import type { Attempt, DB, Difficulty, ErrorType, MistakeEntry, Question } from "./types";
import type { SectionId } from "./taxonomy";

/** Minimum sample size before an accuracy figure is charted. */
export const MIN_SAMPLE = 5;

export interface AnalyticsFilter {
  from?: string; // YYYY-MM-DD inclusive
  to?: string;
  section?: SectionId;
  domainId?: string;
  skillId?: string;
  difficulty?: Difficulty;
  source?: string;
}

export function filterAttempts(db: DB, f: AnalyticsFilter = {}, includeUngraded = false): { a: Attempt; q: Question }[] {
  return eligibleAttempts(db, includeUngraded).filter(({ a, q }) => {
    const d = localDate(new Date(a.createdAt));
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    if (f.section && q.section !== f.section) return false;
    if (f.domainId && q.domainId !== f.domainId) return false;
    if (f.skillId && q.skillId !== f.skillId) return false;
    if (f.difficulty && q.difficulty !== f.difficulty) return false;
    if (f.source && q.sourceName !== f.source) return false;
    return true;
  });
}

export interface Bucket {
  key: string;
  n: number;
  correct: number;
  accuracy: number | null; // null when n < MIN_SAMPLE
  timeMs: number;
}

export function groupAccuracy(items: { a: Attempt; q: Question }[], keyFn: (x: { a: Attempt; q: Question }) => string): Bucket[] {
  const m = new Map<string, Bucket>();
  for (const it of items) {
    const k = keyFn(it);
    const b = m.get(k) ?? { key: k, n: 0, correct: 0, accuracy: null, timeMs: 0 };
    b.n++;
    if (it.a.correct) b.correct++;
    b.timeMs += it.a.timeMs;
    m.set(k, b);
  }
  return [...m.values()].map((b) => ({ ...b, accuracy: b.n >= MIN_SAMPLE ? b.correct / b.n : null }));
}

export function daily(items: { a: Attempt; q: Question }[]) {
  const days = new Map<string, { date: string; questions: number; graded: number; correct: number; timeMs: number }>();
  for (const { a } of items) {
    const date = localDate(new Date(a.createdAt));
    const day = days.get(date) ?? { date, questions: 0, graded: 0, correct: 0, timeMs: 0 };
    const score = attemptCorrectness(a);
    day.questions++;
    if (score !== null) day.graded++;
    if (score) day.correct++;
    day.timeMs += a.timeMs;
    days.set(date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({
    ...d, minutes: Math.round(d.timeMs / 60_000), accuracy: d.graded >= MIN_SAMPLE ? d.correct / d.graded : null,
  }));
}

/** All attempts recorded today (any graded status), excluding demo/invalid. */
export function todayStats(db: DB, now = new Date()) {
  const today = localDate(now);
  let questions = 0,
    timeMs = 0;
  for (const a of Object.values(db.attempts)) {
    if (!isStatsEligible(db.questions[a.questionId]) || isDemoAttempt(db, a)) continue;
    if (localDate(new Date(a.createdAt)) !== today) continue;
    questions++;
    timeMs += a.timeMs;
  }
  for (const r of Object.values(db.vocabReviews)) if (localDate(new Date(r.at)) === today) timeMs += r.durationMs;
  return { questions, timeMs };
}

export function attemptOutcomes(db: DB, attempts: Attempt[]) {
  const out = { correct: 0, incorrect: 0, skipped: 0, ungraded: 0, invalidated: 0, total: 0, graded: 0 };
  for (const a of attempts) {
    const q = db.questions[a.questionId];
    if (!q) continue;
    if (q.invalidated) {
      out.invalidated++;
      continue;
    }
    out.total++;
    const score = attemptCorrectness(a);
    if (score === null) out.ungraded++;
    else {
      out.graded++;
      if (a.skipped) out.skipped++;
      else if (score) out.correct++;
      else out.incorrect++;
    }
  }
  return out;
}

export function totals(db: DB) {
  return attemptOutcomes(db, Object.values(db.attempts).filter((a) => !isDemoAttempt(db, a)));
}

function isRealMistake(db: DB, m: MistakeEntry): boolean {
  return isStatsEligible(db.questions[m.questionId]) && m.attemptIds.some((id) => {
    const a = db.attempts[id];
    return a && !isDemoAttempt(db, a);
  });
}

export function errorDistribution(db: DB): { type: ErrorType | "unclassified"; n: number }[] {
  const m = new Map<ErrorType | "unclassified", number>();
  for (const x of Object.values(db.mistakes)) {
    if (!isRealMistake(db, x)) continue;
    const k = x.errorType ?? "unclassified";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n);
}

export function mistakeCounts(db: DB, now = new Date()) {
  const all = Object.values(db.mistakes).filter((m) => isRealMistake(db, m));
  const open = all.filter((m) => m.status !== "resolved");
  const due = open.filter((m) => new Date(m.nextReviewAt).getTime() <= now.getTime());
  return { total: all.length, open: open.length, due: due.length, resolved: all.length - open.length };
}

export function vocabCounts(db: DB, now = new Date()) {
  const words = Object.values(db.vocab);
  const due = words.filter((w) => w.srs.lastReviewedAt && isDue(w.srs, now)).length;
  const fresh = words.filter((w) => !w.srs.lastReviewedAt).length;
  const reviews = Object.values(db.vocabReviews);
  const recalled = reviews.filter((r) => r.grade !== "again").length;
  return {
    total: words.length,
    due,
    new: fresh,
    mastered: words.filter((w) => w.status === "mastered").length,
    learning: words.filter((w) => w.status === "learning" || w.status === "reviewing").length,
    difficult: words.filter((w) => w.srs.lapses >= 2 || (w.srs.lastReviewedAt && w.srs.ease < 2)).length,
    reviews: reviews.length,
    retention: reviews.length >= MIN_SAMPLE ? recalled / reviews.length : null,
  };
}

export function vocabGrowth(db: DB): { date: string; words: number }[] {
  const days = new Map<string, number>();
  for (const w of Object.values(db.vocab)) {
    const d = localDate(new Date(w.createdAt));
    days.set(d, (days.get(d) ?? 0) + 1);
  }
  let cum = 0;
  return [...days.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, n]) => {
      cum += n;
      return { date, words: cum };
    });
}

export function confidenceVsAccuracy(items: { a: Attempt; q: Question }[]) {
  return (["confident", "unsure", "guessed"] as const).map((c) => {
    const xs = items.filter((x) => x.a.confidence === c);
    const correct = xs.filter((x) => x.a.correct).length;
    return { confidence: c, n: xs.length, correct, accuracy: xs.length >= MIN_SAMPLE ? correct / xs.length : null };
  });
}

/** Compare accuracy of the most recent N graded attempts vs the N before them. */
export function recentImprovement(items: { a: Attempt; q: Question }[], n = 20) {
  if (items.length < n * 2) return null;
  const last = items.slice(-n);
  const prev = items.slice(-2 * n, -n);
  const acc = (xs: typeof items) => xs.filter((x) => x.a.correct).length / xs.length;
  return { recent: acc(last), previous: acc(prev), n };
}
