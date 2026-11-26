import { eap, testInformation, THETA_MAX, THETA_MIN, type Prior, type Quadrature, type ScoredResponse } from "./irt";
import { operationalItems, resolveItem, slotsFor } from "./exam";
import type { SectionId } from "./taxonomy";
import type { AdaptiveExam, ExamRoutingOverride, Question, RoutingDecision } from "./types";

/**
 * Module 2 routing, following the method the Digital SAT Suite Technical Manual documents
 * (§5.2, §6.2): a provisional EAP ability estimate from the operational module 1 items only,
 * with a uniform prior on [−5, 5] and 101 quadrature points, compared with a routing point set
 * at median student performance ("roughly half of all test takers are routed to the
 * higher-difficulty module").
 *
 * The official cut and item parameters are not published. Under the simulator's estimated
 * parameters the reference population is assumed to be N(0, 1), so the median is θ = 0. A
 * package may set its own `thetaCut`, or opt into maximum-information routing
 * (Luecht & Nungester, 1998) when it ships parameters for both module 2 forms.
 *
 * Inputs are restricted to correctness of operational module 1 items and item parameters.
 * Confidence, response time, pretest items and historical mastery are never used.
 */
export interface RoutingConfig {
  version: string;
  prior: Prior;
  quadrature: Quadrature;
  /** Default routing point: θ of the median student in the reference population. */
  thetaCut: number;
}

export const ROUTING_CONFIGS: Record<string, RoutingConfig> = {
  "ascend-routing-v1": {
    version: "ascend-routing-v1",
    prior: { kind: "uniform" },
    quadrature: { min: THETA_MIN, max: THETA_MAX, points: 101 },
    thetaCut: 0,
  },
};
export const CURRENT_ROUTING_VERSION = "ascend-routing-v1";
/** Fixed branch used only when module 1 has no usable scored items. Flagged on the decision. */
export const NO_EVIDENCE_BRANCH = "lower" as const;

export interface RoutingResponse {
  questionId: string;
  /** Grade at routing time; null (ungraded) counts as incorrect. */
  correct: boolean | null;
}

export function routeSection(params: {
  exam: AdaptiveExam;
  section: SectionId;
  questions: Record<string, Question>;
  responses: RoutingResponse[];
  now: Date;
  configVersion?: string;
}): RoutingDecision {
  const { exam, section, questions } = params;
  const config = ROUTING_CONFIGS[params.configVersion ?? CURRENT_ROUTING_VERSION];
  if (!config) throw new Error(`Unknown routing configuration ${params.configVersion}`);
  const slots = slotsFor(section);
  const stage1 = exam.modules[slots.stage1];
  const lower = exam.modules[slots.lower];
  const higher = exam.modules[slots.higher];
  if (!stage1 || !lower || !higher) throw new Error(`Exam ${exam.id} is missing ${section} modules`);

  const byId = new Map(params.responses.map((r) => [r.questionId, r.correct]));
  let estimated = 0;
  const scored: ScoredResponse[] = [];
  for (const item of operationalItems(stage1)) {
    const q = questions[item.questionId];
    if (!q || q.invalidated) continue;
    const resolved = resolveItem(item, q);
    if (resolved.fromLabel) estimated++;
    scored.push({ params: resolved.params, correct: byId.get(item.questionId) === true });
  }
  const est = eap(scored, config.prior, config.quadrature);
  const base = {
    section,
    configVersion: config.version,
    theta: est.theta,
    thetaSd: est.sd,
    operationalCorrect: scored.filter((r) => r.correct).length,
    operationalTotal: scored.length,
    estimatedParamCount: estimated,
    decidedAt: params.now.toISOString(),
  };
  const override: ExamRoutingOverride = exam.routing ?? { method: "theta-cut", thetaCut: config.thetaCut };
  // With no usable module 1 evidence the estimate is just the prior. Record an explicit
  // fallback instead of presenting the prior as an ability-based decision.
  if (scored.length === 0)
    return { ...base, method: override.method, ...(override.method === "theta-cut" ? { thetaCut: override.thetaCut } : {}), branch: NO_EVIDENCE_BRANCH, fallback: "no-evidence" };
  if (override.method === "theta-cut")
    return { ...base, method: "theta-cut", thetaCut: override.thetaCut, branch: est.theta >= override.thetaCut ? "higher" : "lower" };
  const info = (m: typeof lower) => testInformation(est.theta, operationalItems(m)
    .filter((i) => questions[i.questionId] && !questions[i.questionId].invalidated)
    .map((i) => resolveItem(i, questions[i.questionId]).params));
  const information = { lower: info(lower), higher: info(higher) };
  return { ...base, method: "max-information", information, branch: information.higher >= information.lower ? "higher" : "lower" };
}
