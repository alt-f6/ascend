import { z } from "zod";
import { ERROR_TYPES } from "./types";
import { parseNumeric } from "./grading";

/** Versioned import formats. Bump the literal when a breaking change is made. */
export const PRACTICE_SET_SCHEMA_VERSION = 1;
export const VOCAB_SCHEMA_VERSION = 1;
export const TUTOR_REVIEW_SCHEMA_VERSION = 1;
export const ADAPTIVE_EXAM_SCHEMA_VERSION = 1;

const text = (max = 20_000) => z.string().max(max);
const optText = (max = 20_000) => z.string().max(max).optional();
const recordId = z.string().min(1).max(200).refine((id) =>
  id.trim() === id && !Object.hasOwn(Object.prototype, id),
  "Use a nonreserved ID without surrounding whitespace");

export const sectionSchema = z.enum(["math", "rw"]);

const difficultySchema = z
  .string()
  .transform((s) => s.toLowerCase())
  .pipe(z.enum(["easy", "medium", "hard"]));

const typeSchema = z
  .string()
  .transform((s) => {
    const v = s.toLowerCase();
    if (["mcq", "multiple_choice", "multiple-choice", "mc"].includes(v)) return "mcq";
    if (["spr", "numeric", "student_produced", "student-produced", "grid_in", "grid-in"].includes(v)) return "spr";
    return v;
  })
  .pipe(z.enum(["mcq", "spr"]));

const sectionInput = z
  .string()
  .transform((s) => {
    const v = s.toLowerCase().replace(/[^a-z]/g, "");
    if (v === "math") return "math";
    if (["rw", "readingwriting", "readingandwriting", "reading", "english"].includes(v)) return "rw";
    return v;
  })
  .pipe(sectionSchema);

export const vocabItemSchema = z.object({
  word: z.string().trim().min(1).max(100),
  partOfSpeech: optText(40),
  translationRu: optText(300),
  definition: optText(1000),
  example: optText(1000),
  synonyms: z.array(z.string().max(100)).max(30).optional(),
  antonyms: z.array(z.string().max(100)).max(30).optional(),
  confusedWith: z.array(z.string().max(100)).max(30).optional(),
  notes: optText(2000),
  sourceQuestionId: optText(200),
});

const optionSchema = z.union([
  z.object({ id: z.string().min(1).max(4), text: text(5000) }),
  z.string().max(5000),
]);

export const tableSchema = z.object({
  caption: optText(500),
  headers: z.array(z.string().max(200)).min(1).max(12),
  rows: z.array(z.array(z.string().max(200)).max(12)).max(50),
});

export const graphSchema = z.object({
  kind: z.enum(["line", "scatter"]),
  title: optText(200),
  xLabel: optText(100),
  yLabel: optText(100),
  series: z
    .array(
      z.object({
        name: z.string().max(100),
        points: z.array(z.tuple([z.number().finite(), z.number().finite()])).max(500),
      }),
    )
    .min(1)
    .max(6),
});

export const questionInputSchema = z
  .object({
    id: recordId,
    section: sectionInput,
    domain: z.string().min(1).max(200),
    skill: z.string().min(1).max(200),
    subskill: optText(200),
    difficulty: difficultySchema,
    type: typeSchema,
    passage: optText(),
    secondaryPassage: optText(),
    prompt: text().min(1),
    options: z.array(optionSchema).max(6).optional(),
    correctAnswer: z.union([z.string().max(100), z.number(), z.null()]).optional(),
    acceptedAnswers: z.array(z.union([z.string().max(100), z.number()])).max(20).optional(),
    gradingTolerance: z.number().nonnegative().max(1000).optional(),
    explanation: optText(),
    alternativeSolution: optText(),
    desmosStrategy: optText(),
    vocabulary: z.array(vocabItemSchema).max(50).optional(),
    tags: z.array(z.string().max(60)).max(30).optional(),
    table: tableSchema.optional(),
    graph: graphSchema.optional(),
  })
  .superRefine((q, ctx) => {
    const ids = q.options?.map((o, i) => (typeof o === "string" ? String.fromCharCode(65 + i) : o.id.toUpperCase())) ?? [];
    if (q.type === "mcq") {
      if (ids.length < 2)
        ctx.addIssue({ code: "custom", path: ["options"], message: "Multiple-choice questions need at least 2 options" });
      if (new Set(ids).size !== ids.length)
        ctx.addIssue({ code: "custom", path: ["options"], message: "Option IDs must be unique" });
    }
    const validateKey = (value: string | number, path: (string | number)[]) => {
      const key = String(value).trim();
      if (q.type === "mcq" ? !ids.includes(key.toUpperCase()) : !parseNumeric(key))
        ctx.addIssue({ code: "custom", path, message: q.type === "mcq" ? "Answer key must match an option ID" : "Answer key must be a valid integer, decimal or fraction" });
    };
    if (q.correctAnswer != null) validateKey(q.correctAnswer, ["correctAnswer"]);
    q.acceptedAnswers?.forEach((key, i) => validateKey(key, ["acceptedAnswers", i]));
  });

export type QuestionInput = z.infer<typeof questionInputSchema>;

export const practiceSetInputSchema = z.object({
  schemaVersion: z.literal(PRACTICE_SET_SCHEMA_VERSION),
  id: recordId,
  title: z.string().min(1).max(200),
  description: optText(2000),
  section: z.union([sectionInput, z.literal("mixed")]),
  mode: z.enum(["topic", "mixed", "diagnostic", "timed", "learning"]).optional(),
  timeLimitMinutes: z.number().positive().max(600).nullable().optional(),
  source: z.union([
    z.string().max(200),
    z.object({
      type: z.enum(["ai", "official", "manual", "other"]).optional(),
      name: z.string().max(200),
    }),
  ]),
  questions: z.array(questionInputSchema).min(1).max(500),
});

export type PracticeSetInput = z.infer<typeof practiceSetInputSchema>;

// ---------- Adaptive examination packages ----------

export const moduleSlotSchema = z.enum(["rw1", "rw2-lower", "rw2-higher", "math1", "math2-lower", "math2-higher"]);

export const irtInputSchema = z.object({
  a: z.number().min(0.1, "Discrimination below 0.1 carries effectively no information").max(4),
  b: z.number().min(-6).max(6),
  c: z.number().min(0).lt(0.5),
  /** "estimated" (default) or "calibrated" — calibrated requires a provenance note. */
  source: z.enum(["estimated", "calibrated"]).optional(),
  note: optText(1000),
});

export const examQuestionInputSchema = z.intersection(
  questionInputSchema,
  z.object({ pretest: z.boolean().optional(), irt: irtInputSchema.optional() }),
);

export const examModuleInputSchema = z.object({
  id: recordId,
  slot: moduleSlotSchema,
  title: optText(200),
  questions: z.array(examQuestionInputSchema).min(1).max(40),
});

const examRoutingSchema = z.union([
  z.object({ method: z.literal("max-information") }),
  z.object({ method: z.literal("theta-cut"), thetaCut: z.number().min(-4).max(4) }),
]);

export const examHeaderSchema = z.object({
  id: recordId,
  title: z.string().min(1).max(200),
  description: optText(2000),
  sections: z.array(sectionInput).min(1).max(2).refine((s) => new Set(s).size === s.length, "Sections must be unique"),
  source: z.union([
    z.string().max(200),
    z.object({ type: z.enum(["ai", "official", "manual", "other"]).optional(), name: z.string().max(200) }),
  ]),
  provenance: z.object({ generator: optText(200), license: optText(500), notes: optText(2000) }).optional(),
  routing: examRoutingSchema.optional(),
});

export const adaptiveExamInputSchema = examHeaderSchema.extend({
  schemaVersion: z.literal(ADAPTIVE_EXAM_SCHEMA_VERSION),
  kind: z.literal("ascend.adaptiveExam"),
  modules: z.array(examModuleInputSchema).min(1).max(6),
});

export const adaptiveModuleInputSchema = z.object({
  schemaVersion: z.literal(ADAPTIVE_EXAM_SCHEMA_VERSION),
  kind: z.literal("ascend.adaptiveModule"),
  exam: examHeaderSchema,
  module: examModuleInputSchema,
});

export type ExamModuleInput = z.infer<typeof examModuleInputSchema>;
export type ExamHeaderInput = z.infer<typeof examHeaderSchema>;

export const vocabImportSchema = z.union([
  z.object({
    schemaVersion: z.literal(VOCAB_SCHEMA_VERSION),
    kind: z.literal("ascend.vocabulary").optional(),
    words: z.array(vocabItemSchema).min(1).max(2000),
  }),
  z.array(vocabItemSchema).min(1).max(2000),
]);

export const tutorReviewSchema = z.object({
  schemaVersion: z.literal(TUTOR_REVIEW_SCHEMA_VERSION),
  kind: z.literal("ascend.tutorReview"),
  /** Exactly one of sessionId (one session) or examRunId (every module of an adaptive test). */
  sessionId: z.string().min(1).optional(),
  examRunId: z.string().min(1).optional(),
  grades: z
    .array(
      z.object({
        questionId: z.string().min(1),
        correct: z.boolean().optional(),
        correctAnswer: z.union([z.string().max(100), z.number()]).optional(),
        explanation: optText(),
        errorType: z.enum(ERROR_TYPES).optional(),
        rootCause: optText(2000),
        notes: optText(5000),
        invalidate: z.boolean().optional(),
        invalidReason: optText(1000),
      }),
    )
    .max(500),
  vocabulary: z.array(vocabItemSchema).max(500).optional(),
  summary: optText(),
}).refine((r) => (r.sessionId === undefined) !== (r.examRunId === undefined), "Provide exactly one of sessionId or examRunId");

export type TutorReviewInput = z.infer<typeof tutorReviewSchema>;

/** Format zod errors into readable lines with JSON paths. */
export function formatZodError(err: z.ZodError): string[] {
  return err.issues.slice(0, 50).map((i) => {
    const path = i.path.length ? i.path.join(".") : "(root)";
    return `${path}: ${i.message}`;
  });
}
