import { mle, testInformation, type MleResult, type ScoredResponse } from "./irt";
import { EXAM_BLUEPRINT, operationalItems, resolveItem, slotsFor } from "./exam";
import type { SectionId } from "./taxonomy";
import type { AdaptiveExam, Question } from "./types";

/**
 * Estimated section scores for an unofficial simulation. Not a College Board score.
 *
 * Mirrors the structure of the documented Digital SAT method (Technical Manual §5.2, §6.2) with
 * simulator substitutes for the proprietary parts:
 *
 * 1. θ̂ = maximum likelihood estimate (pattern scoring) from every administered operational item
 *    in both modules, bounded to [−5, 5]. Pretest and invalidated items are excluded.
 * 2. θ̂ → scale. College Board links θ to the scale with unpublished equipercentile conversion
 *    tables. If θ is N(0, 1) in the reference population and scale scores follow the published
 *    annual-report distribution, equipercentile linking under normality reduces to
 *    scale = mean + SD·θ. That linear form is used with Class of 2025 total-group moments,
 *    clamped to 200–800 and rounded to the nearest 10. As documented for the real test, an
 *    all-correct pattern converts to the highest score and an all-incorrect one to the lowest.
 *    No route-specific cap exists: a lower-route ceiling arises only because easier items carry
 *    little information about high ability.
 * 3. Range = scale ± SD·cSEM, with cSEM(θ) = 1/√TIF(θ) of the administered operational items
 *    (capped at 1.75, as in the manual) evaluated at the reported score's θ. It reflects
 *    measurement error under the estimated parameters only and is not a validated interval.
 * 4. Insufficient evidence: fewer usable scored items than `minEvidenceShare` of the route, or a
 *    flat likelihood, yields no estimate (and no total).
 */
export interface ScoringConfig {
  version: string;
  /** Reference scale distribution per section (Class of 2025 SAT total group). */
  scale: Record<SectionId, { mean: number; sd: number }>;
  bounds: { min: number; max: number; increment: number };
  csemCap: number;
  /**
   * Minimum share of the route's scored items (50 R&W, 40 Math) that must remain usable after
   * invalidations. Below it, no estimate is reported: a handful of items cannot support one.
   */
  minEvidenceShare: number;
}

export const SCORING_CONFIGS: Record<string, ScoringConfig> = {
  "ascend-scoring-v1": {
    version: "ascend-scoring-v1",
    scale: { rw: { mean: 521, sd: 121 }, math: { mean: 508, sd: 126 } },
    bounds: { min: 200, max: 800, increment: 10 },
    csemCap: 1.75,
    minEvidenceShare: 0.5,
  },
};
export const CURRENT_SCORING_VERSION = "ascend-scoring-v1";
export const SCORE_LABEL = "Estimated SAT Score — Unofficial Simulation";

export interface SectionEstimate {
  status: "estimated";
  section: SectionId;
  branch: "lower" | "higher";
  scaled: number;
  /** Unrounded scale-score standard error (SD × cSEM); totals combine these. */
  se: number;
  range: [number, number];
  theta: number;
  pattern: MleResult["kind"];
  /** Conditional standard error of θ at the reported score. */
  csem: number;
  operationalCorrect: number;
  operationalTotal: number;
  estimatedParamCount: number;
  calibratedParamCount: number;
  configVersion: string;
}

/** Reported instead of a score when the administered evidence cannot support one. */
export interface SectionInsufficient {
  status: "insufficient";
  section: SectionId;
  branch: "lower" | "higher";
  reason: string;
  operationalTotal: number;
  required: number;
  configVersion: string;
}

export type SectionScore = SectionEstimate | SectionInsufficient;

export interface SectionScoreInput {
  exam: AdaptiveExam;
  section: SectionId;
  branch: "lower" | "higher";
  questions: Record<string, Question>;
  /** Grades of administered questions; missing or null counts as incorrect. */
  grades: Record<string, boolean | null>;
  /** Questions to leave out (e.g. invalidated). */
  excluded?: ReadonlySet<string>;
  configVersion?: string;
}

export function roundToIncrement(x: number, inc: number): number {
  return Math.round(x / inc) * inc;
}

export function scoreSection(input: SectionScoreInput): SectionScore {
  const config = SCORING_CONFIGS[input.configVersion ?? CURRENT_SCORING_VERSION];
  if (!config) throw new Error(`Unknown scoring configuration ${input.configVersion}`);
  const { exam, questions } = input;
  const slots = slotsFor(input.section);
  const stage1 = exam.modules[slots.stage1];
  const stage2 = exam.modules[input.branch === "higher" ? slots.higher : slots.lower];
  if (!stage1 || !stage2) throw new Error(`Exam ${exam.id} is missing ${input.section} modules`);
  const administered = [stage1, stage2].flatMap((m) => operationalItems(m))
    .filter((i) => questions[i.questionId] && !questions[i.questionId].invalidated && !input.excluded?.has(i.questionId))
    .map((i) => resolveItem(i, questions[i.questionId]));
  const responses: ScoredResponse[] = administered.map((r) => ({ params: r.params, correct: input.grades[r.questionId] === true }));
  const bp = EXAM_BLUEPRINT[input.section];
  const required = Math.ceil(config.minEvidenceShare * 2 * (bp.questions - bp.pretest));
  const insufficient = (reason: string): SectionInsufficient => ({
    status: "insufficient", section: input.section, branch: input.branch, reason, operationalTotal: responses.length, required, configVersion: config.version,
  });
  if (responses.length < required)
    return insufficient(`Only ${responses.length} usable scored question(s) remain; at least ${required} are needed for an estimate.`);
  const est = mle(responses);
  if (est.kind === "uninformative") return insufficient("The responses carry no usable information about ability under the item parameters.");
  const { mean, sd } = config.scale[input.section];
  const { min, max, increment } = config.bounds;
  const clamp = (x: number) => Math.min(max, Math.max(min, roundToIncrement(x, increment)));
  const scaled = est.kind === "all-correct" ? max : est.kind === "all-incorrect" ? min : clamp(mean + sd * est.theta);
  const reportedTheta = (scaled - mean) / sd;
  const info = testInformation(reportedTheta, administered.map((r) => r.params));
  const csem = Math.min(config.csemCap, info > 0 ? 1 / Math.sqrt(info) : config.csemCap);
  const se = sd * csem;
  return {
    status: "estimated",
    section: input.section,
    branch: input.branch,
    scaled,
    se,
    range: [clamp(scaled - se), clamp(scaled + se)],
    theta: est.theta,
    pattern: est.kind,
    csem,
    operationalCorrect: responses.filter((r) => r.correct).length,
    operationalTotal: responses.length,
    estimatedParamCount: administered.filter((r) => r.fromLabel).length,
    calibratedParamCount: administered.filter((r) => r.calibrated).length,
    configVersion: config.version,
  };
}

export interface TotalScore {
  scaled: number;
  /** Unrounded total standard error, √(SE_RW² + SE_Math²) as in the Technical Manual §6.3.2. */
  se: number;
  range: [number, number];
}

/**
 * Totals combine the unrounded section standard errors in quadrature, then round and clip once.
 * Combining already-clipped section ranges would understate uncertainty near 200 and 800.
 */
export function totalScore(rw: SectionEstimate, math: SectionEstimate): TotalScore {
  const se = Math.sqrt(rw.se ** 2 + math.se ** 2);
  const scaled = rw.scaled + math.scaled;
  const clamp = (x: number) => Math.min(1600, Math.max(400, roundToIncrement(x, 10)));
  return { scaled, se, range: [clamp(scaled - se), clamp(scaled + se)] };
}
