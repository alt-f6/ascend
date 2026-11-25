import { describe, expect, it } from "vitest";
import { gradeAnswer, gradeNumeric, parseNumeric } from "@/lib/grading";
import { dbWithSet } from "./helpers";

describe("parseNumeric", () => {
  it("parses integers, decimals, fractions, negatives", () => {
    expect(parseNumeric("12")).toMatchObject({ num: 12, den: 1 });
    expect(parseNumeric("-0.5")).toMatchObject({ num: -1, den: 2 });
    expect(parseNumeric(".5")).toMatchObject({ num: 1, den: 2 });
    expect(parseNumeric("-1/2")).toMatchObject({ num: -1, den: 2 });
    expect(parseNumeric("10/4")).toMatchObject({ num: 5, den: 2 });
    expect(parseNumeric("−3")).toMatchObject({ num: -3, den: 1 }); // unicode minus
  });
  it("rejects unsafe or invalid input without evaluating it", () => {
    for (const bad of ["", "abc", "1/0", "2+3", "alert(1)", "1 1/2", "1e5", "--1", "1/-2", "Math.PI"])
      expect(parseNumeric(bad)).toBeNull();
  });
});

describe("numeric equivalence", () => {
  it("accepts equivalent fractions and decimals", () => {
    expect(gradeNumeric("-0.5", ["-1/2"]).correct).toBe(true);
    expect(gradeNumeric("-1/2", ["-0.5"]).correct).toBe(true);
    expect(gradeNumeric("10/6", ["5/3"]).correct).toBe(true);
    expect(gradeNumeric("4", ["8/2"]).correct).toBe(true);
  });
  it("applies SAT decimal approximation rules (must fill answer space)", () => {
    expect(gradeNumeric("1.666", ["5/3"]).correct).toBe(true);
    expect(gradeNumeric("1.667", ["5/3"]).correct).toBe(true);
    expect(gradeNumeric("1.6667", ["5/3"]).correct).toBe(false);
    expect(gradeNumeric("1.67", ["5/3"]).correct).toBe(false);
    expect(gradeNumeric("1.7", ["5/3"]).correct).toBe(false);
    expect(gradeNumeric("-.6666", ["-2/3"]).correct).toBe(true);
    expect(gradeNumeric("1.665", ["5/3"]).correct).toBe(false);
  });
  it("honors explicit grading tolerance", () => {
    expect(gradeNumeric("3.14", ["3.14159"], 0.01).correct).toBe(true);
    expect(gradeNumeric("3.1", ["3.14159"], 0.01).correct).toBe(false);
  });
  it("matches College Board's fraction and decimal examples at the SAT character limits", () => {
    for (const answer of ["2/3", ".6666", ".6667", "0.666", "0.667"])
      expect(gradeNumeric(answer, ["2/3"]).correct, answer).toBe(true);
    for (const answer of ["0.66", ".66", "0.67", ".67", "0.6667", "020/30", "01.67"])
      expect(gradeNumeric(answer, ["2/3"]).correct, answer).toBe(false);
    expect(gradeNumeric("01.67", ["5/3"]).correct).toBe(false);
    for (const answer of ["−1/3", "−.3333", "−0.333"])
      expect(gradeNumeric(answer, ["-1/3"]).correct, answer).toBe(true);
    expect(gradeNumeric("−0.3333", ["-1/3"]).correct).toBe(false);
  });
  it("rounds negative halves away from zero and also accepts truncation", () => {
    expect(gradeNumeric("-1.235", ["-2469/2000"]).correct).toBe(true);
    expect(gradeNumeric("-1.234", ["-2469/2000"]).correct).toBe(true);
    expect(gradeNumeric("-1.233", ["-2469/2000"]).correct).toBe(false);
  });
  it("uses exact equivalence and tolerance boundaries without a float allowance", () => {
    expect(gradeNumeric("11111111110/11111111111", ["11111111111/11111111112"], 0).correct).toBe(false);
    expect(gradeNumeric("0.000000000001", ["0"], 0).correct).toBe(false);
    expect(gradeNumeric("3.14", ["3.15"], 0.01).correct).toBe(true);
    expect(gradeNumeric("3.1399999", ["3.15"], 0.01).correct).toBe(false);
    expect(gradeNumeric("1.667", ["5/3"], 0).correct).toBe(false);
  });
});

describe("gradeAnswer", () => {
  const db = dbWithSet();
  it("grades MCQ case-insensitively", () => {
    expect(gradeAnswer(db.questions.q1, "b").correct).toBe(true);
    expect(gradeAnswer(db.questions.q1, "A").correct).toBe(false);
  });
  it("treats empty answers as skipped and incorrect", () => {
    const g = gradeAnswer(db.questions.q1, "  ");
    expect(g.skipped).toBe(true);
    expect(g.correct).toBe(false);
  });
  it("returns null correctness when no answer key exists", () => {
    const q = { ...db.questions.q1, correctAnswer: null };
    expect(gradeAnswer(q, "A").correct).toBeNull();
  });
  it("grades skips as skips even without a key and treats unusable legacy keys as ungraded", () => {
    expect(gradeAnswer({ ...db.questions.q1, correctAnswer: null }, null)).toMatchObject({ correct: false, skipped: true });
    expect(gradeAnswer({ ...db.questions.q2, correctAnswer: "1/0" }, "1")).toMatchObject({ correct: null, skipped: false });
  });
  it("uses corrected answer keys", () => {
    const q = { ...db.questions.q1, keyCorrections: [{ at: "", previous: "B", next: "C", note: "" }] };
    expect(gradeAnswer(q, "C").correct).toBe(true);
    expect(gradeAnswer(q, "B").correct).toBe(false);
  });
});
