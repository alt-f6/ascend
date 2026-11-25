import type { Question } from "./types";

/**
 * Safe numeric parsing for student-produced responses. Never uses eval.
 * Accepted forms: integers ("12", "-3"), decimals ("1.5", ".5", "-0.25"),
 * fractions ("5/3", "-1/2", "-3/-4" is rejected). Mixed numbers ("1 1/2") are
 * rejected, matching Digital SAT rules.
 */
export interface Rational {
  num: number;
  den: number;
  /** Number of digits after the decimal point if entered as a decimal. */
  decimals: number | null;
  raw: string;
}

const INT_RE = /^-?\d+$/;
const DEC_RE = /^-?(\d+)?\.(\d+)$/;
const FRAC_RE = /^(-?\d+)\/(\d+)$/;

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

export function parseNumeric(input: string): Rational | null {
  const raw = input.trim().replace(/−/g, "-");
  if (!raw || raw.length > 24 || /\s/.test(raw)) return null;
  if (INT_RE.test(raw)) {
    const n = Number(raw);
    return Number.isSafeInteger(n) ? { num: n, den: 1, decimals: null, raw } : null;
  }
  const dec = raw.match(DEC_RE);
  if (dec) {
    const neg = raw.startsWith("-");
    const intPart = dec[1] ?? "0";
    const frac = dec[2];
    if (frac.length > 12) return null;
    const den = 10 ** frac.length;
    const num = (Number(intPart) * den + Number(frac)) * (neg ? -1 : 1);
    if (!Number.isSafeInteger(num)) return null;
    const g = gcd(num, den);
    return { num: num / g, den: den / g, decimals: frac.length, raw };
  }
  const fr = raw.match(FRAC_RE);
  if (fr) {
    const num = Number(fr[1]);
    const den = Number(fr[2]);
    if (den === 0 || !Number.isSafeInteger(num) || !Number.isSafeInteger(den)) return null;
    const g = gcd(num, den);
    return { num: num / g, den: den / g, decimals: null, raw };
  }
  return null;
}

export function rationalEquals(a: Rational, b: Rational): boolean {
  return a.num === b.num && a.den === b.den;
}

export function toNumber(r: Rational): number {
  return r.num / r.den;
}

export function satResponseLength(raw: string): number {
  return /^[-−]/.test(raw) ? 6 : 5;
}

/**
 * Digital SAT rule: a decimal approximation is accepted if it fills the
 * available answer space (5 characters for positive answers, 6 for negative,
 * including the decimal point and minus sign) and is truncated or rounded correctly.
 * Questions may override this with an explicit gradingTolerance.
 */
export function decimalApproximationAccepted(student: Rational, exact: Rational): boolean {
  if (student.decimals === null || student.raw.length !== satResponseLength(student.raw)) return false;
  if (!/^-?(0|[1-9]\d*)?\.\d+$/.test(student.raw)) return false;
  const scale = BigInt(10) ** BigInt(student.decimals);
  const scaled = BigInt(exact.num) * scale;
  const den = BigInt(exact.den);
  const truncated = scaled / den;
  const negative = scaled < BigInt(0);
  const remainder = negative ? -(scaled % den) : scaled % den;
  const rounded = remainder * BigInt(2) >= den ? truncated + BigInt(negative ? -1 : 1) : truncated;
  const entered = (BigInt(student.num) * scale) / BigInt(student.den);
  return entered === truncated || entered === rounded;
}

function withinTolerance(a: Rational, b: Rational, tolerance: number): boolean {
  const [mantissa, exponent = "0"] = String(tolerance).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const bound = BigInt(whole + fraction);
  const places = fraction.length - Number(exponent);
  const den = BigInt(a.den) * BigInt(b.den);
  const delta = BigInt(a.num) * BigInt(b.den) - BigInt(b.num) * BigInt(a.den);
  const absolute = delta < BigInt(0) ? -delta : delta;
  return absolute * BigInt(10) ** BigInt(Math.max(0, places)) <= bound * den * BigInt(10) ** BigInt(Math.max(0, -places));
}

export interface GradeResult {
  correct: boolean | null; // null = ungraded (no key)
  skipped: boolean;
  reason: string;
}

/** Answer key in effect, honoring manual key corrections. */
export function effectiveKey(q: Question): string | null {
  const last = q.keyCorrections?.[q.keyCorrections.length - 1];
  return last ? last.next : q.correctAnswer;
}

export function acceptedKeys(q: Question): string[] {
  const key = effectiveKey(q);
  const list = [...(key ? [key] : []), ...(q.keyCorrections?.length ? [] : (q.acceptedAnswers ?? []))];
  return Array.from(new Set(list.map((value) => validAnswerKey(q, value)).filter((value) => value !== null)));
}

export function validAnswerKey(q: Pick<Question, "type" | "options">, answer: string): string | null {
  const key = answer.trim();
  if (q.type === "spr") return parseNumeric(key)?.raw ?? null;
  const letter = key.toUpperCase();
  return q.options?.some((o) => o.id === letter) ? letter : null;
}

export function gradeNumeric(answer: string, keys: string[], tolerance?: number): { correct: boolean; reason: string } {
  const s = parseNumeric(answer);
  if (!s) return { correct: false, reason: `"${answer}" is not a valid numeric response` };
  if (tolerance === undefined && s.raw.length > satResponseLength(s.raw))
    return { correct: false, reason: "Response exceeds the SAT character limit" };
  for (const k of keys) {
    const e = parseNumeric(k);
    if (!e) continue;
    if (rationalEquals(s, e)) return { correct: true, reason: `Equivalent to ${k}` };
    if (tolerance !== undefined && withinTolerance(s, e, tolerance))
      return { correct: true, reason: `Within tolerance ±${tolerance} of ${k}` };
    if (tolerance === undefined && decimalApproximationAccepted(s, e))
      return { correct: true, reason: `Accepted decimal approximation of ${k}` };
  }
  return { correct: false, reason: `Not equivalent to ${keys.join(" or ")}` };
}

export function gradeAnswer(q: Question, answer: string | null): GradeResult {
  const trimmed = answer?.trim() ?? "";
  if (!trimmed) return { correct: false, skipped: true, reason: "Skipped" };
  const keys = acceptedKeys(q);
  if (keys.length === 0) return { correct: null, skipped: false, reason: "No answer key — external grading required" };
  if (q.type === "mcq") {
    const ok = keys.some((k) => k.trim().toUpperCase() === trimmed.toUpperCase());
    return { correct: ok, skipped: false, reason: ok ? "Matches key" : `Key is ${keys[0]}` };
  }
  const r = gradeNumeric(trimmed, keys, q.gradingTolerance);
  return { correct: r.correct, skipped: false, reason: r.reason };
}
