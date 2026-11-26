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

export function isValidParams(p: Partial<IrtParams> | undefined): p is IrtParams {
  return Boolean(p)
    && Number.isFinite(p!.a) && Number.isFinite(p!.b) && Number.isFinite(p!.c)
    && p!.a! > 0 && p!.a! <= 4 && Math.abs(p!.b!) <= 6 && p!.c! >= 0 && p!.c! < 0.5;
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
    const P = Math.min(1 - 1e-12, Math.max(1e-12, probability(theta, r.params)));
    ll += r.correct ? Math.log(P) : Math.log(1 - P);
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
  | { kind: "all-correct"; theta: number }
  | { kind: "all-incorrect"; theta: number };

/**
 * Maximum likelihood estimate bounded to [THETA_MIN, THETA_MAX]. A coarse grid finds the
 * global maximum (3PL likelihoods can be multimodal), then Newton–Raphson refines it.
 * All-correct and all-incorrect patterns have no finite MLE and return the bound.
 */
export function mle(responses: ScoredResponse[]): MleResult {
  if (responses.length === 0) return { kind: "finite", theta: 0 };
  if (responses.every((r) => r.correct)) return { kind: "all-correct", theta: THETA_MAX };
  if (responses.every((r) => !r.correct)) return { kind: "all-incorrect", theta: THETA_MIN };
  let best = THETA_MIN;
  let bestLl = -Infinity;
  for (let i = 0; i <= 1000; i++) {
    const t = THETA_MIN + (i * (THETA_MAX - THETA_MIN)) / 1000;
    const ll = logLikelihood(t, responses);
    if (ll > bestLl) {
      bestLl = ll;
      best = t;
    }
  }
  let theta = best;
  for (let iter = 0; iter < 30; iter++) {
    const h = 1e-4;
    const f0 = logLikelihood(theta, responses);
    const d1 = (logLikelihood(theta + h, responses) - logLikelihood(theta - h, responses)) / (2 * h);
    const d2 = (logLikelihood(theta + h, responses) - 2 * f0 + logLikelihood(theta - h, responses)) / (h * h);
    if (!(d2 < 0)) break;
    const next = Math.min(THETA_MAX, Math.max(THETA_MIN, theta - d1 / d2));
    if (logLikelihood(next, responses) < f0 || Math.abs(next - theta) < 1e-7) {
      if (logLikelihood(next, responses) >= f0) theta = next;
      break;
    }
    theta = next;
  }
  return { kind: "finite", theta };
}
