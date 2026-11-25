import { daysUntil, localDate, uid } from "./ids";
import { mistakeCounts, vocabCounts } from "./analytics";
import { statsBy, weakestSkills } from "./mastery";
import { SKILLS, skillLabel } from "./taxonomy";
import type { DB, StudyTask } from "./types";

export interface Recommendation {
  title: string;
  reason: string;
  href: string;
  type: StudyTask["type"];
  durationMin: number;
  priority: StudyTask["priority"];
}

/**
 * Rule-based recommendations, in priority order:
 * 1. Due mistake retests  2. Due vocabulary reviews  3. Weakest assessed skill
 * 4. Known weak areas still not assessed  5. New vocabulary  6. Full test cadence
 */
export function recommendations(db: DB, now = new Date()): Recommendation[] {
  const out: Recommendation[] = [];
  const mc = mistakeCounts(db, now);
  const vc = vocabCounts(db, now);
  if (mc.due > 0)
    out.push({
      title: `Retest ${Math.min(mc.due, 15)} due mistake${mc.due > 1 ? "s" : ""}`,
      reason: `${mc.due} unresolved mistake(s) are due. Mistakes resolve only after a correct, non-guessed retest.`,
      href: "/mistakes",
      type: "mistakes",
      durationMin: Math.min(45, Math.max(10, mc.due * 2)),
      priority: "high",
    });
  if (vc.due > 0)
    out.push({
      title: `Review ${vc.due} vocabulary card${vc.due > 1 ? "s" : ""}`,
      reason: "Spaced-repetition reviews are due today.",
      href: "/vocabulary?tab=review",
      type: "vocabulary",
      durationMin: Math.min(30, Math.max(5, Math.ceil(vc.due / 3))),
      priority: "high",
    });
  const weak = weakestSkills(db, 2, now);
  for (const w of weak)
    out.push({
      title: `Practice ${skillLabel(w.skillId)}`,
      reason: `${w.stats.state === "weak" ? "Weak" : w.stats.state === "needs_review" ? "Needs review" : "Learning"} — weighted accuracy ${Math.round((w.stats.weightedAccuracy ?? 0) * 100)}% (n=${w.stats.attempts}).`,
      href: `/practice?skill=${encodeURIComponent(w.skillId)}`,
      type: "practice",
      durationMin: 25,
      priority: w.stats.state === "weak" ? "high" : "medium",
    });
  const skillStats = statsBy(db, "skill", now);
  const pending = Object.values(db.learningNotes).filter(
    (n) => n.needsRetest && (!skillStats[n.skillId] || skillStats[n.skillId].state === "not_assessed"),
  );
  const seen = new Set<string>();
  for (const n of pending) {
    if (seen.has(n.skillId)) continue;
    seen.add(n.skillId);
    out.push({
      title: `Independent retest: ${skillLabel(n.skillId)}`,
      reason: n.note,
      href: `/practice?skill=${encodeURIComponent(n.skillId)}`,
      type: "practice",
      durationMin: 20,
      priority: "medium",
    });
  }
  if (vc.new > 0 || vc.total === 0)
    out.push({
      title: vc.total === 0 ? "Start your vocabulary deck" : `Learn ${Math.min(vc.new, db.settings.dailyNewWords)} new words`,
      reason: vc.total === 0 ? "Academic vocabulary is a known weakness. Import or add words." : "Daily new-word goal.",
      href: vc.total === 0 ? "/vocabulary?tab=add" : "/vocabulary?tab=review",
      type: "vocabulary",
      durationMin: 15,
      priority: "medium",
    });
  const days = daysUntil(db.settings.examDate, now);
  const lastFull = Object.values(db.exams)
    .filter((e) => e.type === "bluebook" && e.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const sinceFull = lastFull ? daysUntil(localDate(now), new Date(lastFull.date + "T00:00:00")) : Infinity;
  if (days > 2 && sinceFull >= 7)
    out.push({
      title: "Take a full Bluebook practice test",
      reason: lastFull ? `Last full test was ${sinceFull} days ago.` : "No full practice test recorded yet.",
      href: "/exams",
      type: "full_test",
      durationMin: 135,
      priority: days <= 21 ? "high" : "low",
    });
  if (Object.keys(db.sets).length === 0)
    out.unshift({
      title: "Import your first practice set",
      reason: "No practice questions yet. Generate a set with an AI assistant and import the JSON.",
      href: "/import",
      type: "practice",
      durationMin: 5,
      priority: "high",
    });
  return out;
}

/** Build today's plan within the daily time budget. Replaces only unfinished auto tasks. */
export function generateDailyPlan(db: DB, now = new Date(), budgetMin?: number): DB {
  const date = localDate(now);
  const budget = budgetMin ?? db.settings.dailyStudyMinutes;
  const days = daysUntil(db.settings.examDate, now);
  const tasks = { ...db.tasks };
  for (const t of Object.values(tasks)) if (t.date === date && t.auto && t.status === "todo") delete tasks[t.id];
  const manualMin = Object.values(tasks)
    .filter((t) => t.date === date && t.status !== "skipped")
    .reduce((s, t) => s + t.durationMin, 0);
  let left = budget - manualMin;
  if (days === 1) {
    const id = uid("t");
    tasks[id] = { id, date, title: "Light review + rest before the exam", type: "rest", durationMin: 30, status: "todo", priority: "high", link: "/notebook", auto: true, reason: "Exam is tomorrow." };
    return { ...db, tasks };
  }
  for (const r of recommendations(db, now)) {
    if (left <= 0) break;
    if (r.type === "full_test" && r.durationMin > left) continue;
    const dur = Math.min(r.durationMin, left);
    const id = uid("t");
    tasks[id] = { id, date, title: r.title, type: r.type, durationMin: dur, status: "todo", priority: r.priority, link: r.href, auto: true, reason: r.reason };
    left -= dur;
  }
  if (left >= 20) {
    const weakDefault = SKILLS.find((s) => s.id === "math.algebra.systems-of-two-linear-equations");
    const id = uid("t");
    tasks[id] = {
      id,
      date,
      title: "Theory refresh: review notebook formulas & common mistakes",
      type: "theory",
      durationMin: Math.min(30, left),
      status: "todo",
      priority: "low",
      link: "/notebook",
      auto: true,
      reason: weakDefault ? `Revisit notes for known weak areas (e.g. ${weakDefault.name}).` : "Consolidate notes.",
    };
  }
  return { ...db, tasks };
}
