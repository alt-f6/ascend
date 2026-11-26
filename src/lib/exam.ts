import { isValidParams } from "./irt";
import type { SectionId } from "./taxonomy";
import type { AdaptiveExam, Difficulty, ExamItem, ExamModule, ExamScope, ExamStage, ExamStep, IrtParams, ModuleBranch, ModuleSlotId, Question } from "./types";

/**
 * Digital SAT structure as documented by College Board (see docs/adaptive-sat-research.md).
 * Counts include the two unscored pretest questions in every module.
 */
export const EXAM_BLUEPRINT: Record<SectionId, { questions: number; minutes: number; pretest: number }> = {
  rw: { questions: 27, minutes: 32, pretest: 2 },
  math: { questions: 22, minutes: 35, pretest: 2 },
};
export const BREAK_MINUTES = 10;

export const SLOT_INFO: Record<ModuleSlotId, { section: SectionId; stage: 1 | 2; branch: ModuleBranch }> = {
  rw1: { section: "rw", stage: 1, branch: "standard" },
  "rw2-lower": { section: "rw", stage: 2, branch: "lower" },
  "rw2-higher": { section: "rw", stage: 2, branch: "higher" },
  math1: { section: "math", stage: 1, branch: "standard" },
  "math2-lower": { section: "math", stage: 2, branch: "lower" },
  "math2-higher": { section: "math", stage: 2, branch: "higher" },
};
export const MODULE_SLOTS = Object.keys(SLOT_INFO) as ModuleSlotId[];

export function slotsFor(section: SectionId): { stage1: ModuleSlotId; lower: ModuleSlotId; higher: ModuleSlotId } {
  return section === "rw"
    ? { stage1: "rw1", lower: "rw2-lower", higher: "rw2-higher" }
    : { stage1: "math1", lower: "math2-lower", higher: "math2-higher" };
}

export const STAGE_INFO: Record<ExamStage, { section: SectionId; stage: 1 | 2 }> = {
  rw1: { section: "rw", stage: 1 },
  rw2: { section: "rw", stage: 2 },
  math1: { section: "math", stage: 1 },
  math2: { section: "math", stage: 2 },
};

export function sectionsFor(scope: ExamScope): SectionId[] {
  return scope === "full" ? ["rw", "math"] : [scope];
}

/** Reading and Writing first, then the break, then Math. */
export function stepsFor(scope: ExamScope): ExamStep[] {
  if (scope === "rw") return ["rw1", "rw2"];
  if (scope === "math") return ["math1", "math2"];
  return ["rw1", "rw2", "break", "math1", "math2"];
}

export const SCOPE_LABELS: Record<ExamScope, string> = {
  full: "Full-length",
  rw: "Reading & Writing only",
  math: "Math only",
};

export function stageLabel(stage: ExamStage): string {
  return `${stage.startsWith("rw") ? "Reading and Writing" : "Math"} · Module ${stage.endsWith("1") ? 1 : 2}`;
}

export function slotLabel(slot: ModuleSlotId): string {
  const { section, stage, branch } = SLOT_INFO[slot];
  const name = section === "rw" ? "Reading and Writing" : "Math";
  return stage === 1 ? `${name} Module 1` : `${name} Module 2 (${branch === "lower" ? "lower" : "higher"} difficulty)`;
}

/**
 * Official content domains with the College Board question-count ranges for operational
 * (scored) questions across both modules of a section, used for validation warnings.
 */
export const DOMAIN_BLUEPRINT: Record<string, { share: number; min: number; max: number }> = {
  "rw.craft-and-structure": { share: 0.28, min: 13, max: 15 },
  "rw.information-and-ideas": { share: 0.26, min: 12, max: 14 },
  "rw.standard-english-conventions": { share: 0.26, min: 11, max: 15 },
  "rw.expression-of-ideas": { share: 0.2, min: 8, max: 12 },
  "math.algebra": { share: 0.35, min: 13, max: 15 },
  "math.advanced-math": { share: 0.35, min: 13, max: 15 },
  "math.problem-solving-and-data-analysis": { share: 0.15, min: 5, max: 7 },
  "math.geometry-and-trigonometry": { share: 0.15, min: 5, max: 7 },
};

/**
 * Simulator-specific parameter estimates derived only from the author's difficulty label.
 * They are NOT College Board calibrations. On the D = 1 logistic metric: a = 1.7 (≈ unit
 * discrimination on the normal-ogive metric); b = −1.25 / 0 / +1.25 for easy / medium / hard,
 * assuming the reference population is N(0, 1); c = 0.2 for four-option multiple choice (below
 * the 0.25 blind-guess rate, as fitted 3PL lower asymptotes typically are) and c = 0 for
 * student-produced responses.
 */
export const LABEL_ESTIMATES_VERSION = "label-estimates-v1";
const LABEL_B: Record<Difficulty, number> = { easy: -1.25, medium: 0, hard: 1.25 };

export function labelEstimate(q: Pick<Question, "difficulty" | "type">): IrtParams {
  return { a: 1.7, b: LABEL_B[q.difficulty], c: q.type === "mcq" ? 0.2 : 0 };
}

export interface ResolvedItem {
  questionId: string;
  params: IrtParams;
  /** True when author parameters were missing or unusable and the label estimate was used. */
  fromLabel: boolean;
  calibrated: boolean;
}

/** Author parameters when valid, otherwise the label estimate. Never throws on bad data. */
export function resolveItem(item: ExamItem, q: Pick<Question, "difficulty" | "type">): ResolvedItem {
  if (item.irt && isValidParams(item.irt))
    return { questionId: item.questionId, params: { a: item.irt.a, b: item.irt.b, c: item.irt.c }, fromLabel: false, calibrated: item.irt.source === "calibrated" };
  return { questionId: item.questionId, params: labelEstimate(q), fromLabel: true, calibrated: false };
}

export function moduleSize(section: SectionId): number {
  return EXAM_BLUEPRINT[section].questions;
}

/** Slots required to start an exam for the given scope. */
export function requiredSlots(scope: ExamScope): ModuleSlotId[] {
  return sectionsFor(scope).flatMap((s) => {
    const x = slotsFor(s);
    return [x.stage1, x.lower, x.higher];
  });
}

export function availableScopes(exam: AdaptiveExam): ExamScope[] {
  const has = (s: SectionId) => exam.sections.includes(s) && requiredSlots(s).every((slot) => exam.modules[slot]);
  const out: ExamScope[] = [];
  if (has("rw") && has("math")) out.push("full");
  if (has("rw")) out.push("rw");
  if (has("math")) out.push("math");
  return out;
}

export function missingSlots(exam: AdaptiveExam): ModuleSlotId[] {
  return exam.sections.flatMap((s) => requiredSlots(s)).filter((slot) => !exam.modules[slot]);
}

export function operationalItems(m: ExamModule): ExamItem[] {
  return m.items.filter((i) => !i.pretest);
}

/**
 * Questions imported only as part of an adaptive exam stay out of practice pools so the exam is
 * not spoiled. A question that also belongs to a practice set keeps that explicit membership.
 */
export function isExamOnly(q: Pick<Question, "examIds" | "setIds">): boolean {
  return Boolean(q.examIds?.length) && q.setIds.length === 0;
}
