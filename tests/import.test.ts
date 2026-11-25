import { describe, expect, it } from "vitest";
import { emptyDB } from "@/lib/db";
import { applyPracticeSetImport, applyVocabImport, previewPracticeSetImport, previewVocabImport } from "@/lib/importer";
import { SAMPLE_SET } from "@/lib/sample";
import { PRACTICE_SET_EXAMPLE } from "@/lib/tutor";
import { dbWithSet, makeSetJson } from "./helpers";

describe("practice set import validation", () => {
  it("accepts a valid set and computes distributions", () => {
    const p = previewPracticeSetImport(emptyDB(), makeSetJson());
    expect(p.ok).toBe(true);
    expect(p.questions).toHaveLength(3);
    expect(p.difficulty).toEqual({ medium: 1, hard: 1, easy: 1 });
    expect(p.skills["math.algebra.linear-functions"]).toBe(2);
    expect(p.questions[0].options?.map((o) => o.id)).toEqual(["A", "B", "C", "D"]);
  });
  it("accepts the bundled example and sample sets", () => {
    expect(previewPracticeSetImport(emptyDB(), JSON.stringify(PRACTICE_SET_EXAMPLE)).ok).toBe(true);
    const s = previewPracticeSetImport(emptyDB(), JSON.stringify(SAMPLE_SET), { sample: true });
    expect(s.errors).toEqual([]);
    expect(s.questions.every((q) => q.sourceType === "sample")).toBe(true);
  });
  it("rejects malformed JSON", () => {
    const p = previewPracticeSetImport(emptyDB(), "{not json");
    expect(p.ok).toBe(false);
    expect(p.errors[0]).toMatch(/Invalid JSON/);
  });
  it("reports schema errors with paths", () => {
    const p = previewPracticeSetImport(emptyDB(), makeSetJson({ schemaVersion: 99 }));
    expect(p.ok).toBe(false);
    expect(p.errors.join()).toMatch(/schemaVersion/);
  });
  it("rejects unknown skills and invalid MCQ keys", () => {
    const p = previewPracticeSetImport(
      emptyDB(),
      makeSetJson({}, [
        { id: "x", section: "math", domain: "Algebra", skill: "Telepathy", difficulty: "easy", type: "spr", prompt: "?" },
        { id: "y", section: "math", domain: "Algebra", skill: "Linear functions", difficulty: "easy", type: "mcq", prompt: "?", options: ["a", "b"], correctAnswer: "E" },
      ]),
    );
    expect(p.ok).toBe(false);
    expect(p.errors.join("\n")).toMatch(/correctAnswer: Answer key must match/);
  });
  it("resolves skill names case-insensitively and via aliases", () => {
    const p = previewPracticeSetImport(
      emptyDB(),
      makeSetJson({}, [{ id: "z", section: "Math", domain: "algebra", skill: "number of solutions", difficulty: "Hard", type: "numeric", prompt: "?", correctAnswer: 3 }]),
    );
    expect(p.ok).toBe(true);
    expect(p.questions[0].skillId).toBe("math.algebra.systems-of-two-linear-equations");
    expect(p.questions[0].type).toBe("spr");
    expect(p.questions[0].correctAnswer).toBe("3");
  });
  it("supports sets without answer keys", () => {
    const p = previewPracticeSetImport(
      emptyDB(),
      makeSetJson({}, [{ id: "n", section: "math", domain: "Algebra", skill: "Linear functions", difficulty: "easy", type: "spr", prompt: "?" }]),
    );
    expect(p.ok).toBe(true);
    expect(p.missingKeyCount).toBe(1);
    expect(p.questions[0].correctAnswer).toBeNull();
  });
  it("rejects invalid numeric keys, invalid alternatives, duplicate choices and reserved IDs", () => {
    const input = JSON.parse(makeSetJson());
    input.questions[0] = { ...input.questions[0], id: "__proto__", options: [{ id: "a", text: "first" }, { id: "A", text: "second" }, { id: "B", text: "third" }], acceptedAnswers: ["Z"] };
    input.questions[1].correctAnswer = "1/0";
    const p = previewPracticeSetImport(emptyDB(), JSON.stringify(input));
    expect(p.ok).toBe(false);
    for (const path of ["questions.0.id", "questions.0.options", "questions.0.acceptedAnswers.0", "questions.1.correctAnswer"])
      expect(p.errors.join("\n")).toContain(path);
  });
  it("recognizes a usable alternative as an answer key", () => {
    const input = JSON.parse(makeSetJson());
    input.questions[0].correctAnswer = null;
    input.questions[0].acceptedAnswers = [" b "];
    const p = previewPracticeSetImport(emptyDB(), JSON.stringify(input));
    expect(p.missingKeyCount).toBe(0);
    expect(p.questions[0].acceptedAnswers).toEqual(["B"]);
  });
  it("keeps a source explicitly described as unofficial marked unofficial", () => {
    const p = previewPracticeSetImport(emptyDB(), makeSetJson({ source: "Unofficial Bluebook-style set by Claude" }));
    expect(p.set?.sourceType).toBe("ai");
    expect(p.questions.every((q) => q.unofficial)).toBe(true);
  });
});

describe("duplicate detection", () => {
  it("blocks re-importing the same set id", () => {
    const db = dbWithSet();
    const p = previewPracticeSetImport(db, makeSetJson());
    expect(p.ok).toBe(false);
    expect(p.setExists).toBe(true);
  });
  it("reuses identical questions and flags conflicting ids", () => {
    const db = dbWithSet();
    const same = previewPracticeSetImport(db, makeSetJson({ id: "set2" }));
    expect(same.ok).toBe(true);
    expect(same.reusedQuestionIds).toEqual(["q1", "q2", "q3"]);
    const conflict = previewPracticeSetImport(
      db,
      makeSetJson({ id: "set3" }, [{ id: "q1", section: "math", domain: "Algebra", skill: "Linear functions", difficulty: "easy", type: "spr", prompt: "Different" }]),
    );
    expect(conflict.ok).toBe(false);
    expect(conflict.conflictingQuestionIds).toEqual(["q1"]);
  });
  it("detects content duplicates under different ids", () => {
    const db = dbWithSet();
    const json = JSON.parse(makeSetJson({ id: "set4" }));
    json.questions = [{ ...json.questions[0], id: "other-id" }];
    const p = previewPracticeSetImport(db, JSON.stringify(json));
    expect(p.contentDuplicates).toEqual([{ id: "other-id", existingId: "q1" }]);
  });
  it("import as copy re-keys everything and never touches existing data", () => {
    const db = dbWithSet();
    const before = JSON.stringify(db.questions);
    const p = previewPracticeSetImport(db, makeSetJson(), { asCopy: true });
    expect(p.ok).toBe(true);
    const next = applyPracticeSetImport(db, p);
    expect(Object.keys(next.sets)).toHaveLength(2);
    expect(JSON.stringify(db.questions)).toBe(before);
    expect(Object.keys(next.questions)).toHaveLength(6);
  });
  it("refuses to apply an invalid preview", () => {
    const db = emptyDB();
    const p = previewPracticeSetImport(db, "[]");
    expect(() => applyPracticeSetImport(db, p)).toThrow();
  });
  it("rejects a changed stimulus or answer key without adding any records", () => {
    const db = dbWithSet();
    const input = JSON.parse(makeSetJson({ id: "another" }));
    input.questions[0].secondaryPassage = "Text 2";
    input.questions[1].table = { headers: ["x"], rows: [["3"]] };
    input.questions[2].correctAnswer = "-1/3";
    const before = JSON.stringify(db);
    const p = previewPracticeSetImport(db, JSON.stringify(input));
    expect(p.conflictingQuestionIds).toEqual(["q1", "q2", "q3"]);
    expect(() => applyPracticeSetImport(db, p)).toThrow();
    expect(JSON.stringify(db)).toBe(before);
  });
  it("does not reuse real question IDs for a demo set", () => {
    const p = previewPracticeSetImport(dbWithSet(), makeSetJson({ id: "demo" }), { sample: true });
    expect(p.conflictingQuestionIds).toEqual(["q1", "q2", "q3"]);
  });
});

describe("vocabulary import", () => {
  it("imports words and skips duplicates case-insensitively", () => {
    const db = emptyDB();
    const p = previewVocabImport(db, JSON.stringify({ schemaVersion: 1, words: [{ word: "Ubiquitous" }, { word: "ubiquitous" }, { word: "terse" }] }));
    expect(p.newWords.map((w) => w.word)).toEqual(["Ubiquitous", "terse"]);
    expect(p.duplicates).toEqual(["ubiquitous"]);
    const next = applyVocabImport(db, p);
    const again = previewVocabImport(next, JSON.stringify([{ word: "TERSE" }]));
    expect(again.newWords).toHaveLength(0);
    expect(again.duplicates).toEqual(["TERSE"]);
  });
  it("rejects whitespace-only words atomically and recognizes equivalent Unicode spellings", () => {
    const db = emptyDB();
    const invalid = previewVocabImport(db, '[{"word":"word"},{"word":"  "}]');
    expect(invalid.ok).toBe(false);
    expect(() => applyVocabImport(db, invalid)).toThrow();
    const valid = previewVocabImport(db, JSON.stringify([{ word: "  Café " }, { word: "Cafe\u0301" }]));
    expect(valid.newWords.map((w) => w.word)).toEqual(["Café"]);
    expect(valid.duplicates).toHaveLength(1);
  });
});
