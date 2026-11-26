import type { IrtParams } from "./types";

/**
 * Item response theory primitives. Framework-free and deterministic.
 *
 *   P(θ) = c + (1 − c) / (1 + exp(−D·a·(θ − b)))
 *
 * D = 1, the parameterization the Digital SAT Suite Technical Manual reports for its 3PL
 * model; student-produced response items use c = 0 (the dichotomous graded response model
 * reduces to the 2PL). Formulas are textbook (Lord, 1980; Bock & Mislevy, 1982). Nothing here
 * is College Board item calibration.
 */

export const D = 1;
/** θ range used by the Digital SAT Suite (Technical Manual, §6.2). */
export const THETA_MIN = -5;
export const THETA_MAX = 5;

export function probability(theta: number, { a, b, c }: IrtParams): number {
  return c + (1 - c) / (1 + Math.exp(-D * a * (theta - b)));
}

/** Fisher information of a 3PL item at θ. */
export function information(theta: number, p: IrtParams): number {
  const P = probability(theta, p);
  const Q = 1 - P;
  if (P <= 0 || Q <= 0) return 0;
  const r = (P - p.c) / (1 - p.c);
  return D * D * p.a * p.a * (Q / P) * r * r;
}

export function testInformation(theta: number, items: IrtParams[]): number {
  return items.reduce((sum, p) => sum + information(theta, p), 0);
}

/** Discriminations below this carry effectively no information on [−5, 5] and are rejected. */
export const MIN_DISCRIMINATION = 0.1;

export function isValidParams(p: Partial<IrtParams> | undefined): p is IrtParams {
  return Boolean(p)
    && Number.isFinite(p!.a) && Number.isFinite(p!.b) && Number.isFinite(p!.c)
    && p!.a! >= MIN_DISCRIMINATION && p!.a! <= 4 && Math.abs(p!.b!) <= 6 && p!.c! >= 0 && p!.c! < 0.5;
}

function softplus(x: number): number {
  return Math.max(x, 0) + Math.log1p(Math.exp(-Math.abs(x)));
}

function logSigmoid(z: number): number {
  return -softplus(-z);
}

/** log P(correct | θ) and log P(incorrect | θ), computed without forming 1 − P. */
export function logProbabilities(theta: number, { a, b, c }: IrtParams): { correct: number; incorrect: number } {
  const z = D * a * (theta - b);
  const logOneMinusC = Math.log1p(-c);
  const upper = logOneMinusC + logSigmoid(z);
  let correct = upper;
  if (c > 0) {
    const lc = Math.log(c);
    const hi = Math.max(lc, upper);
    correct = hi + Math.log1p(Math.exp(-Math.abs(lc - upper)));
  }
  return { correct, incorrect: logOneMinusC + logSigmoid(-z) };
}

export type Prior = { kind: "normal"; mean: number; sd: number } | { kind: "uniform" };

export interface Quadrature {
  min: number;
  max: number;
  points: number;
}

export interface Estimate {
  theta: number;
  /** Posterior standard deviation of θ (EAP only). */
  sd: number;
}

export interface ScoredResponse {
  params: IrtParams;
  correct: boolean;
}

function nodes({ min, max, points }: Quadrature): number[] {
  const step = (max - min) / (points - 1);
  return Array.from({ length: points }, (_, i) => min + i * step);
}

export function logLikelihood(theta: number, responses: ScoredResponse[]): number {
  let ll = 0;
  for (const r of responses) {
    const lp = logProbabilities(theta, r.params);
    ll += r.correct ? lp.correct : lp.incorrect;
  }
  return ll;
}

/** Expected a posteriori estimate on a fixed quadrature grid. With no responses the prior mean is returned. */
export function eap(responses: ScoredResponse[], prior: Prior, quad: Quadrature): Estimate {
  const xs = nodes(quad);
  const logPost = xs.map((t) => {
    const lp = prior.kind === "normal" ? -0.5 * ((t - prior.mean) / prior.sd) ** 2 : 0;
    return lp + logLikelihood(t, responses);
  });
  const peak = Math.max(...logPost);
  const w = logPost.map((l) => Math.exp(l - peak));
  const total = w.reduce((s, x) => s + x, 0);
  const mean = xs.reduce((s, t, i) => s + t * w[i], 0) / total;
  const variance = xs.reduce((s, t, i) => s + (t - mean) ** 2 * w[i], 0) / total;
  return { theta: mean, sd: Math.sqrt(variance) };
}

export type MleResult =
  | { kind: "finite"; theta: number }
  /** Mixed pattern whose likelihood is maximized at a bound of [−5, 5] (no interior maximum). */
  | { kind: "boundary"; theta: number }
  | { kind: "all-correct"; theta: number }
  | { kind: "all-incorrect"; theta: number }
  /** The likelihood is numerically flat over [−5, 5]; no estimate is supported. */
  | { kind: "uninformative"; theta: number };

const GRID_POINTS = 1000;
const FLAT_TOLERANCE = 1e-9;

/**
 * Maximum likelihood estimate bounded to [THETA_MIN, THETA_MAX]. A 1,001-point grid locates the
 * global maximum (3PL likelihoods can be multimodal); golden-section search then refines it
 * within the neighbouring grid cells, which is safeguarded because it never leaves the bracket.
 * All-correct and all-incorrect patterns have no finite MLE and return the bound; a maximum on
 * the bound for a mixed pattern is reported as "boundary"; a flat likelihood as "uninformative".
 */
export function mle(responses: ScoredResponse[]): MleResult {
  if (responses.length === 0) return { kind: "uninformative", theta: 0 };
  if (responses.every((r) => r.correct)) return { kind: "all-correct", theta: THETA_MAX };
  if (responses.every((r) => !r.correct)) return { kind: "all-incorrect", theta: THETA_MIN };
  const step = (THETA_MAX - THETA_MIN) / GRID_POINTS;
  let best = 0;
  let bestLl = -Infinity;
  let worstLl = Infinity;
  for (let i = 0; i <= GRID_POINTS; i++) {
    const ll = logLikelihood(THETA_MIN + i * step, responses);
    if (ll > bestLl) {
      bestLl = ll;
      best = i;
    }
    worstLl = Math.min(worstLl, ll);
  }
  if (!(bestLl - worstLl > FLAT_TOLERANCE)) return { kind: "uninformative", theta: 0 };
  let lo = THETA_MIN + Math.max(0, best - 1) * step;
  let hi = THETA_MIN + Math.min(GRID_POINTS, best + 1) * step;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let x1 = hi - ratio * (hi - lo);
  let x2 = lo + ratio * (hi - lo);
  let f1 = logLikelihood(x1, responses);
  let f2 = logLikelihood(x2, responses);
  for (let iter = 0; iter < 80 && hi - lo > 1e-10; iter++) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + ratio * (hi - lo);
      f2 = logLikelihood(x2, responses);
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - ratio * (hi - lo);
      f1 = logLikelihood(x1, responses);
    }
  }
  const theta = (lo + hi) / 2;
  if (best === 0 && logLikelihood(THETA_MIN, responses) >= logLikelihood(theta, responses)) return { kind: "boundary", theta: THETA_MIN };
  if (best === GRID_POINTS && logLikelihood(THETA_MAX, responses) >= logLikelihood(theta, responses)) return { kind: "boundary", theta: THETA_MAX };
  return { kind: "finite", theta };
}
