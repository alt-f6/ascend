import { emptyDB } from "@/lib/db";
import { applyPracticeSetImport, previewPracticeSetImport } from "@/lib/importer";
import { PRACTICE_SET_SCHEMA_VERSION } from "@/lib/schemas";
import type { DB } from "@/lib/types";

export function makeSetJson(overrides: Record<string, unknown> = {}, questions?: unknown[]) {
  return JSON.stringify({
    schemaVersion: PRACTICE_SET_SCHEMA_VERSION,
    id: "set1",
    title: "Test set",
    section: "math",
    timeLimitMinutes: 10,
    source: "Claude",
    questions: questions ?? [
      {
        id: "q1",
        section: "math",
        domain: "Algebra",
        skill: "Linear functions",
        subskill: "Slope",
        difficulty: "medium",
        type: "mcq",
        prompt: "Pick B",
        options: ["one", "two", "three", "four"],
        correctAnswer: "B",
      },
      {
        id: "q2",
        section: "math",
        domain: "Algebra",
        skill: "Linear functions",
        difficulty: "hard",
        type: "spr",
        prompt: "Slope?",
        correctAnswer: "5/3",
      },
      {
        id: "q3",
        section: "math",
        domain: "Algebra",
        skill: "Systems of two linear equations",
        difficulty: "easy",
        type: "spr",
        prompt: "x?",
        correctAnswer: "-1/2",
      },
    ],
    ...overrides,
  });
}

export function dbWithSet(json = makeSetJson()): DB {
  const db = emptyDB();
  const p = previewPracticeSetImport(db, json);
  if (!p.ok) throw new Error(p.errors.join("\n"));
  return applyPracticeSetImport(db, p);
}
