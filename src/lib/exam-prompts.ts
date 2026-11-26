import { DOMAIN_BLUEPRINT, EXAM_BLUEPRINT, SLOT_INFO, slotLabel } from "./exam";
import { ADAPTIVE_EXAM_SCHEMA_VERSION } from "./schemas";
import { DOMAINS } from "./taxonomy";
import type { ModuleSlotId } from "./types";

/** Ascend authoring targets for difficulty mixes. These are simulator guidance, not College Board specifications. */
export const DIFFICULTY_TARGETS: Record<"stage1" | "lower" | "higher", string> = {
  stage1: "a broad mix: roughly one third easy, one third medium, one third hard",
  lower: "mostly easier: roughly 45% easy, 40% medium, 15% hard",
  higher: "mostly harder: roughly 15% easy, 35% medium, 50% hard",
};

const EXAMPLE_HEADER = {
  id: "claude-adaptive-001",
  title: "Claude Adaptive Practice Test 1",
  description: "Original AI-generated adaptive practice test.",
  sections: ["rw", "math"],
  source: { type: "ai", name: "Claude" },
  provenance: { generator: "Claude", license: "Original content generated for personal study" },
};

const EXAMPLE_RW = {
  id: "claude-adaptive-001-rw1-01",
  section: "rw",
  domain: "Craft and Structure",
  skill: "Words in Context",
  difficulty: "medium",
  type: "mcq",
  passage: "Original passage of 25–150 words …",
  prompt: "Which choice completes the text with the most logical and precise word or phrase?",
  options: ["…", "…", "…", "…"],
  correctAnswer: "C",
  explanation: "Why C is correct and the others are not.",
};

const EXAMPLE_MATH = {
  id: "claude-adaptive-001-math1-07",
  section: "math",
  domain: "Advanced Math",
  skill: "Nonlinear functions",
  difficulty: "hard",
  type: "spr",
  prompt: "Original question text with LaTeX such as $f(x) = 2^x$ …",
  correctAnswer: "7/2",
  acceptedAnswers: ["3.5"],
  explanation: "Worked solution.",
  pretest: true,
};

function domainTable(section: "rw" | "math"): string {
  return DOMAINS.filter((d) => d.section === section)
    .map((d) => `  - ${d.name} (${d.skills.map((s) => s.name).join("; ")}): ${DOMAIN_BLUEPRINT[d.id].min}–${DOMAIN_BLUEPRINT[d.id].max} scored questions per route (module 1 + module 2)`)
    .join("\n");
}

const RULES = `Content rules:
- Every question must be ORIGINAL. Do not reproduce or paraphrase College Board, Bluebook, Khan Academy or any other published test items.
- Use the official domain and skill names exactly as listed. "difficulty": easy | medium | hard.
- Reading and Writing: every question is four-option multiple choice ("type": "mcq", options A–D) with a single best answer. Passages are 25–150 words; put the text in "passage" (and "secondaryPassage" for cross-text questions) and the question in "prompt". Order each module by domain: Craft and Structure, Information and Ideas, Standard English Conventions, Expression of Ideas. Within a domain group questions by skill and then from easiest to hardest; Standard English Conventions from easiest to hardest regardless of skill.
- Math: about 75% four-option multiple choice and 25% student-produced response ("type": "spr"). Arrange each module from easiest to hardest, mixing all four domains. SPR answers must fit in 5 characters (6 with a minus sign); give "correctAnswer" and any equivalent forms in "acceptedAnswers". Use LaTeX inside $…$ and escape backslashes in JSON ("\\\\frac"). Optional "table" { "headers": [...], "rows": [[...]] } and "graph" { "kind": "line"|"scatter", "series": [{ "name", "points": [[x,y],...] }] }.
- Exactly two questions per module have "pretest": true (unscored). They look like any other question, never sit in the first two or last two positions, and in Reading and Writing they sit next to questions of the same skill.
- Every question needs an answer key and an "explanation". Verify each key twice; ambiguous questions are worse than none.
- Do not include "irt" parameters unless they come from a documented calibration (then add "source": "calibrated" and a "note"). Ascend estimates parameters from the difficulty label.
- Question ids must be unique across the whole exam. Return ONLY valid JSON, no markdown fences.`;

export function buildExamGenerationPrompt(): string {
  return `You are generating an original adaptive Digital SAT practice test for the Ascend app (kind "ascend.adaptiveExam", schemaVersion ${ADAPTIVE_EXAM_SCHEMA_VERSION}).

The test is multistage adaptive. Each section has module 1 plus two module 2 forms: a lower-difficulty and a higher-difficulty form. A student takes module 1 and one of the two module 2 forms. Six modules, 147 questions:
- "rw1", "rw2-lower", "rw2-higher": ${EXAM_BLUEPRINT.rw.questions} Reading and Writing questions each (${EXAM_BLUEPRINT.rw.questions - EXAM_BLUEPRINT.rw.pretest} scored + ${EXAM_BLUEPRINT.rw.pretest} pretest).
- "math1", "math2-lower", "math2-higher": ${EXAM_BLUEPRINT.math.questions} Math questions each (${EXAM_BLUEPRINT.math.questions - EXAM_BLUEPRINT.math.pretest} scored + ${EXAM_BLUEPRINT.math.pretest} pretest).

Difficulty mix of each module's scored questions:
- module 1: ${DIFFICULTY_TARGETS.stage1}
- lower module 2: ${DIFFICULTY_TARGETS.lower}
- higher module 2: ${DIFFICULTY_TARGETS.higher}
Every module must still contain more than one difficulty level.

Domain distribution (official College Board ranges for scored questions):
Reading and Writing
${domainTable("rw")}
Math
${domainTable("math")}
Spread each domain roughly evenly across module 1 and each module 2 form.

${RULES}

Format:
${JSON.stringify({ schemaVersion: ADAPTIVE_EXAM_SCHEMA_VERSION, kind: "ascend.adaptiveExam", ...EXAMPLE_HEADER, modules: [{ id: "claude-adaptive-001-rw1", slot: "rw1", questions: [EXAMPLE_RW, "… 26 more"] }, { id: "claude-adaptive-001-math1", slot: "math1", questions: [EXAMPLE_MATH, "… 21 more"] }, "… four more modules"] }, null, 2)}

A full test is long. If you cannot finish all 147 questions in one reply, use the per-module prompt instead and generate one module per reply.`;
}

export function buildModuleGenerationPrompt(slot: ModuleSlotId, header: Record<string, unknown> = EXAMPLE_HEADER): string {
  const info = SLOT_INFO[slot];
  const bp = EXAM_BLUEPRINT[info.section];
  const target = info.stage === 1 ? DIFFICULTY_TARGETS.stage1 : DIFFICULTY_TARGETS[info.branch as "lower" | "higher"];
  const example = info.section === "rw" ? EXAMPLE_RW : EXAMPLE_MATH;
  return `You are generating ONE module of an original adaptive Digital SAT practice test for the Ascend app (kind "ascend.adaptiveModule", schemaVersion ${ADAPTIVE_EXAM_SCHEMA_VERSION}).

Module: ${slotLabel(slot)} (slot "${slot}"). Exactly ${bp.questions} questions: ${bp.questions - bp.pretest} scored and ${bp.pretest} with "pretest": true.
Difficulty mix of scored questions: ${target}.
Cover all four ${info.section === "rw" ? "Reading and Writing" : "Math"} domains in proportion:
${domainTable(info.section)}
(These ranges are for module 1 plus one module 2 together; a single module holds about half.)

The "exam" header must be IDENTICAL in every module file of the same test (same id, title, source and sections). Ascend combines the six modules into one test; it can be started once every module is imported.

${RULES}

Format:
${JSON.stringify({ schemaVersion: ADAPTIVE_EXAM_SCHEMA_VERSION, kind: "ascend.adaptiveModule", exam: header, module: { id: `${String(header.id ?? "exam")}-${slot}`, slot, questions: [{ ...example, id: `${String(header.id ?? "exam")}-${slot}-01` }, `… ${bp.questions - 1} more`] } }, null, 2)}`;
}
