import type { Attempt, DB, Difficulty, Question } from "./types";
import { questionContentKey } from "./importer";
import { attemptCorrectness } from "./session";

export type MasteryState = "not_assessed" | "weak" | "learning" | "needs_review" | "mastered";

export const MASTERY_LABELS: Record<MasteryState, string> = {
  not_assessed: "Not assessed",
  weak: "Weak",
  learning: "Learning",
  needs_review: "Needs review",
  mastered: "Mastered",
};

/**
 * Transparent, rule-based mastery. These are heuristics, not calibrated scores.
 *
 * Evidence weight per graded attempt:
 *   - independent (first time seeing the question, no hints): 1.0
 *   - repeat attempt of a previously seen question: 0.25
 *   - hints used (explanation revealed): 0.25
 *   × difficulty factor: easy 0.8, medium 1.0, hard 1.25
 * Credit for a correct answer:
 *   - confident or unrated: 1.0, unsure: 0.75, guessed: 0 (guesses never raise mastery)
 *
 * Excluded: invalidated questions, demo (sample) questions, ungraded attempts.
 */
export const MASTERY_RULES = {
  minEvidence: 3,
  masteredMinIndependent: 6,
  masteredAccuracy: 0.85,
  masteredRecent: 0.8,
  learningAccuracy: 0.6,
  staleDays: 21,
  recentWindow: 8,
  regressionDrop: 0.15,
};

const DIFF_FACTOR: Record<Difficulty, number> = { easy: 0.8, medium: 1, hard: 1.25 };

export interface SkillStats {
  attempts: number;
  correct: number;
  uniqueQuestions: number;
  independentAttempts: number;
  independentCorrect: number;
  weightedAccuracy: number | null;
  rawAccuracy: number | null;
  recentAccuracy: number | null;
  recentCount: number;
  avgTimeMs: number | null;
  difficulty: Record<Difficulty, { attempts: number; correct: number }>;
  confidence: { confident: number; unsure: number; guessed: number; none: number };
  correctGuesses: number;
  hardOrMediumCorrect: number;
  lastPracticed: string | null;
  evidence: number;
  state: MasteryState;
  reasons: string[];
}

export function isStatsEligible(q: Question | undefined): q is Question {
  return Boolean(q && !q.invalidated && q.sourceType !== "sample");
}

export function isDemoAttempt(db: DB, a: Attempt): boolean {
  const setId = db.sessions[a.sessionId]?.setId;
  return db.questions[a.questionId]?.sourceType === "sample" || Boolean(setId && db.sets[setId]?.sourceType === "sample");
}

/** Real attempts in chronological order, with skips normalized and repeats identified. */
export function eligibleAttempts(db: DB, includeUngraded = false): { a: Attempt; q: Question }[] {
  const out: { a: Attempt; q: Question }[] = [];
  const seen = new Set<string>();
  const ordered = Object.values(db.attempts).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const keys = new Map<string, string>();
  for (const a of ordered) {
    const q = db.questions[a.questionId];
    if (!isStatsEligible(q) || isDemoAttempt(db, a)) continue;
    const key = keys.get(q.id) ?? questionContentKey(q);
    keys.set(q.id, key);
    const previouslySeen = a.previouslySeen || seen.has(key);
    seen.add(key);
    const correct = attemptCorrectness(a);
    if (correct === null && !includeUngraded) continue;
    out.push({ a: correct === a.correct && previouslySeen === a.previouslySeen ? a : { ...a, correct, previouslySeen }, q });
  }
  return out;
}

export function computeStats(items: { a: Attempt; q: Question }[], now = new Date()): SkillStats {
  const diff: SkillStats["difficulty"] = {
    easy: { attempts: 0, correct: 0 },
    medium: { attempts: 0, correct: 0 },
    hard: { attempts: 0, correct: 0 },
  };
  const conf = { confident: 0, unsure: 0, guessed: 0, none: 0 };
  let correct = 0,
    indep = 0,
    indepCorrect = 0,
    w = 0,
    wc = 0,
    timeSum = 0,
    correctGuesses = 0,
    hmCorrect = 0;
  const uniq = new Set<string>();
  let last: string | null = null;
  let lastIndependent: string | null = null;
  const credits: { credit: number; weight: number }[] = [];
  const independentQuestions = new Set<string>();
  for (const { a, q } of items) {
    uniq.add(q.id);
    const ok = a.correct === true;
    if (ok) correct++;
    diff[q.difficulty].attempts++;
    if (ok) diff[q.difficulty].correct++;
    conf[a.confidence ?? "none"]++;
    if (ok && a.confidence === "guessed") correctGuesses++;
    timeSum += a.timeMs;
    if (!last || a.createdAt > last) last = a.createdAt;
    const independent = !a.previouslySeen && !a.hintsUsed && !independentQuestions.has(q.id);
    if (independent) {
      independentQuestions.add(q.id);
      if (!lastIndependent || a.createdAt > lastIndependent) lastIndependent = a.createdAt;
      indep++;
      if (ok && a.confidence !== "guessed") indepCorrect++;
    }
    const weight = (independent ? 1 : 0.25) * DIFF_FACTOR[q.difficulty];
    const credit = ok ? (a.confidence === "guessed" ? 0 : a.confidence === "unsure" ? 0.75 : 1) : 0;
    if (ok && credit > 0 && q.difficulty !== "easy" && independent) hmCorrect++;
    w += weight;
    wc += weight * credit;
    credits.push({ credit, weight });
  }
  const R = MASTERY_RULES;
  const recent = credits.slice(-R.recentWindow);
  const recentAcc = recent.length ? recent.reduce((s, x) => s + x.credit * x.weight, 0) / recent.reduce((s, x) => s + x.weight, 0) : null;
  const weighted = w > 0 ? wc / w : null;
  const stats: SkillStats = {
    attempts: items.length,
    correct,
    uniqueQuestions: uniq.size,
    independentAttempts: indep,
    independentCorrect: indepCorrect,
    weightedAccuracy: weighted,
    rawAccuracy: items.length ? correct / items.length : null,
    recentAccuracy: recentAcc,
    recentCount: recent.length,
    avgTimeMs: items.length ? timeSum / items.length : null,
    difficulty: diff,
    confidence: conf,
    correctGuesses,
    hardOrMediumCorrect: hmCorrect,
    lastPracticed: last,
    evidence: Math.round(w * 100) / 100,
    state: "not_assessed",
    reasons: [],
  };
  const reasons: string[] = [];
  if (w < R.minEvidence || weighted === null) {
    reasons.push(`Evidence weight ${stats.evidence} < ${R.minEvidence} (need more independent attempts)`);
    stats.state = "not_assessed";
    stats.reasons = reasons;
    return stats;
  }
  const pctS = (x: number) => `${Math.round(x * 100)}%`;
  reasons.push(`Weighted accuracy ${pctS(weighted)} over evidence weight ${stats.evidence}`);
  if (correctGuesses) reasons.push(`${correctGuesses} correct guess(es) earned no credit`);
  const daysSince = lastIndependent ? (now.getTime() - new Date(lastIndependent).getTime()) / 86_400_000 : Infinity;
  if (weighted < R.learningAccuracy) {
    stats.state = "weak";
    reasons.push(`Below ${pctS(R.learningAccuracy)} → Weak`);
  } else if (
    weighted >= R.masteredAccuracy &&
    indep >= R.masteredMinIndependent &&
    (recentAcc ?? 0) >= R.masteredRecent &&
    hmCorrect >= 2
  ) {
    if (daysSince > R.staleDays) {
      stats.state = "needs_review";
      reasons.push(`Last independent practice was ${Math.floor(daysSince)} days ago → Needs review`);
    } else {
      stats.state = "mastered";
      reasons.push(
        `≥${pctS(R.masteredAccuracy)} weighted, ≥${R.masteredMinIndependent} independent attempts, recent ≥${pctS(R.masteredRecent)}, ≥2 medium/hard correct → Mastered`,
      );
    }
  } else if (recentAcc !== null && recentAcc < weighted - R.regressionDrop && recent.length >= 4) {
    stats.state = "needs_review";
    reasons.push(`Recent accuracy ${pctS(recentAcc)} dropped below overall → Needs review`);
  } else {
    stats.state = "learning";
    if (indep < R.masteredMinIndependent) reasons.push(`Only ${indep} independent attempt(s); mastery needs ${R.masteredMinIndependent}`);
    if (hmCorrect < 2) reasons.push(`Needs ≥2 independent correct medium/hard questions`);
    if (weighted < R.masteredAccuracy) reasons.push(`Weighted accuracy below ${pctS(R.masteredAccuracy)}`);
  }
  stats.reasons = reasons;
  return stats;
}

export type Level = "section" | "domain" | "skill" | "subskill";

export function keyFor(level: Level, q: Question): string {
  switch (level) {
    case "section":
      return q.section;
    case "domain":
      return q.domainId;
    case "skill":
      return q.skillId;
    case "subskill":
      return `${q.skillId}::${q.subskill ?? "(general)"}`;
  }
}

export function statsBy(db: DB, level: Level, now = new Date()): Record<string, SkillStats> {
  const groups: Record<string, { a: Attempt; q: Question }[]> = {};
  for (const it of eligibleAttempts(db)) (groups[keyFor(level, it.q)] ??= []).push(it);
  const out: Record<string, SkillStats> = {};
  for (const [k, items] of Object.entries(groups)) out[k] = computeStats(items, now);
  return out;
}

const STATE_RANK: Record<MasteryState, number> = { weak: 0, needs_review: 1, learning: 2, not_assessed: 3, mastered: 4 };

/** Weakest assessed skills first; ties broken by lower weighted accuracy. */
export function weakestSkills(db: DB, limit = 5, now = new Date()): { skillId: string; stats: SkillStats }[] {
  return Object.entries(statsBy(db, "skill", now))
    .filter(([, s]) => s.state !== "not_assessed" && s.state !== "mastered")
    .sort((a, b) => STATE_RANK[a[1].state] - STATE_RANK[b[1].state] || (a[1].weightedAccuracy ?? 0) - (b[1].weightedAccuracy ?? 0))
    .slice(0, limit)
    .map(([skillId, stats]) => ({ skillId, stats }));
}
