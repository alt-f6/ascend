import { localDate, uid } from "./ids";
import type { DB, FlashMode, ReviewGrade, SrsState, VocabStatus } from "./types";

/**
 * Simple SM-2-style scheduler.
 * - again: relearn in 10 minutes, ease −0.2, lapse counted
 * - hard:  interval × 1.2 (min 1 day), ease −0.15
 * - good:  interval × ease (first success: 1 day, second: 3 days)
 * - easy:  interval × ease × 1.3 (first success: 4 days), ease +0.15
 * Ease is clamped to [1.3, 3.0].
 */
const MIN_EASE = 1.3;
const MAX_EASE = 3.0;
const DAY = 86_400_000;

export function newSrsState(now = new Date()): SrsState {
  return { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, due: now.toISOString(), lastReviewedAt: null };
}

export function schedule(state: SrsState, grade: ReviewGrade, now = new Date()): SrsState {
  let { ease, intervalDays, reps, lapses } = state;
  const t = now.getTime();
  let dueMs: number;
  switch (grade) {
    case "again":
      ease -= 0.2;
      lapses += reps > 0 ? 1 : 0;
      reps = 0;
      intervalDays = 0;
      dueMs = t + 10 * 60_000;
      break;
    case "hard":
      ease -= 0.15;
      intervalDays = Math.max(1, intervalDays * 1.2);
      reps += 1;
      dueMs = t + intervalDays * DAY;
      break;
    case "good":
      intervalDays = reps === 0 ? 1 : reps === 1 ? Math.max(3, intervalDays * ease) : intervalDays * ease;
      reps += 1;
      dueMs = t + intervalDays * DAY;
      break;
    case "easy":
      intervalDays = reps === 0 ? 4 : Math.max(4, intervalDays * ease * 1.3);
      ease += 0.15;
      reps += 1;
      dueMs = t + intervalDays * DAY;
      break;
  }
  ease = Math.min(MAX_EASE, Math.max(MIN_EASE, ease));
  intervalDays = Math.round(intervalDays * 100) / 100;
  return { ease, intervalDays, reps, lapses, due: new Date(dueMs).toISOString(), lastReviewedAt: now.toISOString() };
}

export function statusFromSrs(s: SrsState): VocabStatus {
  if (!s.lastReviewedAt) return "unknown";
  if (s.intervalDays >= 21) return "mastered";
  if (s.intervalDays >= 3) return "reviewing";
  return "learning";
}

export function isDue(s: SrsState, now = new Date()): boolean {
  return new Date(s.due).getTime() <= now.getTime();
}

export function vocabReviewQueue(db: DB, now = new Date()): string[] {
  const words = Object.values(db.vocab);
  const due = words.filter((w) => w.srs.lastReviewedAt && isDue(w.srs, now)).sort((a, b) => a.srs.due.localeCompare(b.srs.due));
  const firstReview = new Map<string, string>();
  for (const r of Object.values(db.vocabReviews)) {
    const previous = firstReview.get(r.wordId);
    if (!previous || r.at < previous) firstReview.set(r.wordId, r.at);
  }
  const today = localDate(now);
  const introduced = words.filter((w) => {
    const first = firstReview.get(w.id);
    return first && localDate(new Date(first)) === today;
  }).length;
  const fresh = words.filter((w) => !w.srs.lastReviewedAt && isDue(w.srs, now))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, Math.max(0, db.settings.dailyNewWords - introduced));
  return [...due, ...fresh].map((w) => w.id);
}

export function recordVocabReview(db: DB, wordId: string, grade: ReviewGrade, mode: FlashMode, durationMs: number, now = new Date()): DB {
  const w = db.vocab[wordId];
  if (!w || !isDue(w.srs, now)) return db;
  const srs = schedule(w.srs, grade, now);
  const r = { id: uid("r"), wordId, at: now.toISOString(), grade, mode, durationMs };
  return {
    ...db,
    vocab: { ...db.vocab, [w.id]: { ...w, srs, status: statusFromSrs(srs) } },
    vocabReviews: { ...db.vocabReviews, [r.id]: r },
  };
}
