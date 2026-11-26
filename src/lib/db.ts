import { z } from "zod";
import { graphSchema, tableSchema, vocabItemSchema } from "./schemas";
import { ERROR_TYPES, type DB, type Settings } from "./types";
import { findActiveRun, validateAdaptiveGraph } from "./exam-run";

export const DB_SCHEMA_VERSION = 3;

export const COLLECTIONS = [
  "settings",
  "sets",
  "questions",
  "sessions",
  "attempts",
  "mistakes",
  "vocab",
  "vocabReviews",
  "notes",
  "tasks",
  "exams",
  "learningNotes",
  "historical",
  "customSubskills",
  "adaptiveExams",
  "examRuns",
] as const satisfies readonly (keyof DB)[];

export function defaultSettings(): Settings {
  return {
    examDate: "2026-12-05",
    officialScores: { total: 1320, math: 670, rw: 650 },
    targets: { total: 1500, math: 790, rw: 710 },
    dailyStudyMinutes: 120,
    dailyQuestionGoal: 40,
    dailyNewWords: 15,
    theme: "dark",
    practiceTheme: "light",
    sidebarCollapsed: false,
  };
}

export function emptyDB(): DB {
  return {
    schemaVersion: DB_SCHEMA_VERSION,
    settings: defaultSettings(),
    sets: {},
    questions: {},
    sessions: {},
    attempts: {},
    mistakes: {},
    vocab: {},
    vocabReviews: {},
    notes: {},
    tasks: {},
    exams: {},
    learningNotes: {},
    historical: {},
    customSubskills: {},
    adaptiveExams: {},
    examRuns: {},
  };
}

/** Seed only confirmed student information. No fabricated attempts or statistics. */
export function seedDB(): DB {
  const db = emptyDB();
  db.exams["exam_official_1"] = {
    id: "exam_official_1",
    date: "",
    type: "official",
    total: 1320,
    math: 670,
    rw: 650,
    testNumber: "",
    notes: "Official SAT result (date not recorded).",
    previouslySeen: false,
    officialTiming: true,
  };
  const ln = (id: string, skillId: string, note: string, needsRetest: boolean, subskill?: string) => {
    db.learningNotes[id] = { id, skillId, note, needsRetest, ...(subskill ? { subskill } : {}) };
  };
  ln(
    "ln_nos",
    "math.algebra.systems-of-two-linear-equations",
    "Number of Solutions: studied, requires independent retesting.",
    true,
    "Number of Solutions",
  );
  ln("ln_linfn", "math.algebra.linear-functions", "Linear Functions: studied, requires independent retesting.", true);
  ln(
    "ln_perp",
    "math.algebra.linear-functions",
    "Perpendicular Lines: practiced, with a previous sign mistake.",
    true,
    "Perpendicular Lines",
  );
  ln("ln_wic", "rw.craft-and-structure.words-in-context", "Words in Context: requires diagnostic assessment.", true);
  ln("ln_vocab", "rw.craft-and-structure.words-in-context", "Vocabulary: self-reported weakness.", false, "Academic vocabulary");
  db.historical["hist_nos"] = {
    id: "hist_nos",
    label: "Number of Solutions — preliminary result",
    skillId: "math.algebra.systems-of-two-linear-equations",
    subskill: "Number of Solutions",
    correct: 7,
    total: 10,
    minutes: 12,
    verified: false,
    note: "Preliminary result. Grading not independently verified. Excluded from mastery calculations.",
  };
  return db;
}

/**
 * Migrations: each function upgrades from version N to N+1.
 * Never drop user data; fill missing collections with defaults.
 */
const MIGRATIONS: Record<number, (db: Record<string, unknown>) => Record<string, unknown>> = {
  // 0 → 1: unversioned/partial data. Fill defaults.
  0: (db) => ({ ...db, schemaVersion: 1 }),
  // Legacy sessions started their timer at creation. Keep their active time and recover the wall-clock deadline.
  1: (db) => ({
    ...db,
    schemaVersion: 2,
    ...(db.sessions === undefined ? {} : {
      sessions: Object.fromEntries(Object.entries(requireRecord(db.sessions, "sessions")).map(([id, value]) => {
        const s = requireRecord(value, `sessions.${id}`);
        const started = typeof s.startedAt === "string" ? Date.parse(s.startedAt) : NaN;
        const limit = s.timeLimitMs;
        if (limit !== null && (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0 || !Number.isFinite(started)))
          throw new Error(`Invalid timer in session ${id}`);
        return [id, { ...s, deadlineAt: limit === null ? null : started + limit }];
      })),
    }),
  }),
  // 2 → 3: adaptive practice tests. New collections only; existing records are untouched.
  2: (db) => ({ ...db, schemaVersion: 3, adaptiveExams: db.adaptiveExams ?? {}, examRuns: db.examRuns ?? {} }),
};

function requireRecord(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid database object: ${name}`);
  return value as Record<string, unknown>;
}

export function migrate(raw: unknown): DB {
  let db = { ...requireRecord(raw, "root") };
  let v = db.schemaVersion === undefined ? 0 : Number(db.schemaVersion);
  if (db.schemaVersion !== undefined && (typeof db.schemaVersion !== "number" || !Number.isInteger(v) || v < 0))
    throw new Error("Invalid database schema version");
  if (v > DB_SCHEMA_VERSION) throw new Error(`Data was created by a newer version of Ascend (schema ${v}).`);
  while (v < DB_SCHEMA_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new Error(`No migration from schema ${v}`);
    db = step(db);
    v = db.schemaVersion as number;
  }
  const base = emptyDB();
  const out = { ...base } as unknown as Record<string, unknown>;
  for (const key of COLLECTIONS) {
    if (db[key] === undefined) continue;
    const val = requireRecord(db[key], key);
    if (key === "settings") {
      out.settings = {
        ...base.settings, ...val,
        officialScores: { ...base.settings.officialScores, ...(val.officialScores === undefined ? {} : requireRecord(val.officialScores, "officialScores")) },
        targets: { ...base.settings.targets, ...(val.targets === undefined ? {} : requireRecord(val.targets, "targets")) },
      };
    } else out[key] = val;
  }
  out.schemaVersion = DB_SCHEMA_VERSION;
  return out as unknown as DB;
}

// ---------- Backup ----------

export const BACKUP_APP_ID = "ascend";

const str = z.string();
const timestamp = str.refine((s) => Number.isFinite(Date.parse(s)), "Invalid timestamp");
const strs = z.array(str);
const num = z.number();
const nonnegative = num.nonnegative();
const bool = z.boolean();
const nullableStr = str.nullable();
const section = z.enum(["math", "rw"]);
const setSection = z.enum(["math", "rw", "mixed"]);
const mode = z.enum(["topic", "mixed", "diagnostic", "timed", "learning"]);
const sourceType = z.enum(["ai", "official", "manual", "sample", "other"]);
const confidence = z.enum(["confident", "unsure", "guessed"]).nullable();
const gradeSource = z.enum(["auto", "manual", "tutor", "ungraded"]);
const sessionKind = z.enum(["set", "custom", "mistakes", "adaptive"]);
const moduleSlot = z.enum(["rw1", "rw2-lower", "rw2-higher", "math1", "math2-lower", "math2-higher"]);
const examStage = z.enum(["rw1", "rw2", "math1", "math2"]);
const finite = z.number().finite();
const errorType = z.enum(ERROR_TYPES).nullable();
const score = z.object({ total: num, math: num, rw: num });
const response = z.object({ answer: nullableStr, eliminated: strs, marked: bool, confidence, timeMs: nonnegative, flaggedWords: strs, revealed: bool.optional() });
const objects = <T extends z.ZodType>(schema: T) => z.record(str, schema);

// Validate before replacing local data. Use the migrated payload for restoration so unknown fields survive.
const backupDataSchema = z.object({
  settings: z.object({
    examDate: str, officialScores: score, targets: score, dailyStudyMinutes: nonnegative,
    dailyQuestionGoal: nonnegative, dailyNewWords: nonnegative, theme: z.enum(["light", "dark"]),
    practiceTheme: z.enum(["light", "dark"]), sidebarCollapsed: bool,
  }),
  sets: objects(z.object({
    id: str, title: str, description: str, section: setSection, mode, timeLimitMinutes: num.positive().nullable(),
    sourceName: str, sourceType, questionIds: strs, importedAt: timestamp,
  })),
  questions: objects(z.object({
    id: str, setIds: strs, section, domainId: str, skillId: str, subskill: str.optional(), difficulty: z.enum(["easy", "medium", "hard"]),
    type: z.enum(["mcq", "spr"]), prompt: str, passage: str.optional(), secondaryPassage: str.optional(),
    options: z.array(z.object({ id: str, text: str })).optional(), correctAnswer: nullableStr,
    acceptedAnswers: strs.optional(), gradingTolerance: nonnegative.optional(), explanation: str.optional(),
    alternativeSolution: str.optional(), desmosStrategy: str.optional(), vocabulary: z.array(vocabItemSchema).optional(),
    tags: strs, table: tableSchema.optional(), graph: graphSchema.optional(), sourceName: str, sourceType, unofficial: bool,
    contentHash: str, createdAt: timestamp, invalidated: z.object({ at: timestamp, reason: str }).optional(),
    ambiguous: z.object({ at: timestamp, note: str }).optional(), tutorExplanation: str.optional(),
    keyCorrections: z.array(z.object({ at: timestamp, previous: nullableStr, next: str, note: str })).optional(),
    examIds: strs.optional(),
  })),
  sessions: objects(z.object({
    id: str, setId: nullableStr, kind: sessionKind, title: str, mode, questionIds: strs,
    timeLimitMs: num.positive().nullable(), deadlineAt: num.nullable(), status: z.enum(["in_progress", "submitted"]),
    startedAt: timestamp, submittedAt: timestamp.optional(), autoSubmitted: bool.optional(), elapsedMs: nonnegative,
    currentIndex: z.number().int().nonnegative(), responses: objects(response),
    examRunId: str.optional(), examSlot: moduleSlot.optional(),
  }).refine((s) => (s.timeLimitMs === null ? s.deadlineAt === null : s.deadlineAt === Date.parse(s.startedAt) + s.timeLimitMs)
    && (s.status === "submitted") === Boolean(s.submittedAt), "Inconsistent session timing")),
  attempts: objects(z.object({
    id: str, sessionId: str, questionId: str, answer: nullableStr, correct: bool.nullable(), skipped: bool,
    timeMs: nonnegative, confidence, previouslySeen: bool, hintsUsed: bool, mode, kind: sessionKind, createdAt: timestamp,
    gradeSource, originalCorrect: bool.nullable().optional(),
    regrades: z.array(z.object({ at: timestamp, from: bool.nullable(), to: bool.nullable(), source: gradeSource, note: str.optional() })).optional(),
  })),
  mistakes: objects(z.object({
    id: str, questionId: str, attemptIds: strs, reason: z.enum(["incorrect", "skipped", "guessed", "ungraded"]), errorType,
    rootCause: str, notes: str, status: z.enum(["unreviewed", "learning", "ready", "resolved"]), nextReviewAt: timestamp,
    createdAt: timestamp, updatedAt: timestamp,
    retests: z.array(z.object({ at: timestamp, attemptId: str, correct: bool, confidence })),
  })),
  vocab: objects(z.object({
    id: str, word: str, partOfSpeech: str, translationRu: str, definition: str, example: str,
    synonyms: strs, antonyms: strs, confusedWith: strs, sourceQuestionId: nullableStr, notes: str,
    status: z.enum(["unknown", "learning", "reviewing", "mastered"]), createdAt: timestamp,
    srs: z.object({ ease: num.positive(), intervalDays: nonnegative, reps: nonnegative, lapses: nonnegative, due: timestamp, lastReviewedAt: timestamp.nullable() }),
  })),
  vocabReviews: objects(z.object({
    id: str, wordId: str, at: timestamp, grade: z.enum(["again", "hard", "good", "easy"]),
    mode: z.enum(["en_meaning", "ru_en", "def_word", "cloze", "context"]), durationMs: nonnegative,
  })),
  notes: objects(z.object({
    id: str, title: str, body: str, kind: z.enum(["note", "formula", "shortcut", "desmos", "explanation", "common_mistake"]),
    section: section.nullable(), domainId: nullableStr, skillId: nullableStr, folder: str, tags: strs,
    favorite: bool, linkedQuestionIds: strs, linkedMistakeIds: strs, createdAt: timestamp, updatedAt: timestamp,
  })),
  tasks: objects(z.object({
    id: str, date: str, title: str, type: z.enum(["practice", "mistakes", "vocabulary", "theory", "full_test", "rest"]),
    durationMin: nonnegative, status: z.enum(["todo", "done", "skipped"]), priority: z.enum(["high", "medium", "low"]),
    link: nullableStr, auto: bool, reason: str.optional(),
  })),
  exams: objects(z.object({
    id: str, date: str, type: z.enum(["official", "bluebook", "other"]), total: num, math: num, rw: num,
    testNumber: str, notes: str, previouslySeen: bool, officialTiming: bool,
  })),
  learningNotes: objects(z.object({ id: str, skillId: str, subskill: str.optional(), note: str, needsRetest: bool })),
  historical: objects(z.object({
    id: str, label: str, skillId: str, subskill: str.optional(), correct: nonnegative, total: nonnegative, minutes: nonnegative,
    verified: bool, note: str,
  })),
  customSubskills: objects(strs),
  adaptiveExams: objects(z.object({
    id: str, title: str, description: str, sourceName: str, sourceType, sections: z.array(section).min(1),
    modules: z.partialRecord(moduleSlot, z.object({
      id: str, slot: moduleSlot, section, title: str, importedAt: timestamp,
      items: z.array(z.object({
        questionId: str, pretest: bool,
        irt: z.object({ a: finite, b: finite, c: finite, source: z.enum(["estimated", "calibrated"]), note: str.optional() }).optional(),
      })),
    })),
    provenance: z.object({ generator: str.optional(), license: str.optional(), notes: str.optional() }),
    routing: z.union([z.object({ method: z.literal("max-information") }), z.object({ method: z.literal("theta-cut"), thetaCut: finite })]).optional(),
    createdAt: timestamp,
  })),
  examRuns: objects(z.object({
    id: str, examId: str, title: str, scope: z.enum(["full", "rw", "math"]), mode: z.enum(["strict", "untimed"]),
    status: z.enum(["in_progress", "completed"]), steps: z.array(z.union([examStage, z.literal("break")])),
    modules: z.partialRecord(examStage, z.object({ slot: moduleSlot, sessionId: str })),
    routing: z.partialRecord(section, z.object({
      section, configVersion: str, method: z.enum(["max-information", "theta-cut"]), branch: z.enum(["lower", "higher"]),
      theta: finite, thetaSd: finite, operationalCorrect: nonnegative, operationalTotal: nonnegative,
      information: z.object({ lower: finite, higher: finite }).optional(), thetaCut: finite.optional(),
      estimatedParamCount: nonnegative, decidedAt: timestamp, fallback: z.literal("no-evidence").optional(),
    })),
    break: z.object({ startedAt: timestamp, deadlineAt: num.nullable(), endedAt: timestamp.optional() }).nullable(),
    irregularities: z.array(z.object({
      at: timestamp, kind: z.enum(["late_start", "break_overrun", "auto_submitted"]), step: z.union([examStage, z.literal("break")]), detail: str,
    })),
    routingVersion: str, scoringVersion: str, createdAt: timestamp, completedAt: timestamp.optional(), abandonedAt: timestamp.optional(),
    completionInputs: z.object({ grades: z.record(str, bool.nullable()), excluded: strs }).optional(),
  })),
});

export const backupSchema = z.object({
  app: z.literal(BACKUP_APP_ID),
  backupVersion: z.literal(1),
  exportedAt: z.string(),
  data: z
    .object({
      schemaVersion: z.number().int().nonnegative(),
      settings: z.record(z.string(), z.unknown()),
    })
    .catchall(z.record(z.string(), z.unknown())),
});

export function createBackup(db: DB): string {
  return JSON.stringify({ app: BACKUP_APP_ID, backupVersion: 1, exportedAt: new Date().toISOString(), data: db }, null, 2);
}

/**
 * Download offered when changes cannot be saved. While a practice test is in progress it holds
 * only that test's responses and timing: never question content or answer keys, which would
 * unseal modules the student has not opened.
 */
export function recoveryExport(db: DB, saved?: DB): string {
  const run = findActiveRun(db) ?? (saved && findActiveRun(saved));
  if (!run) return createBackup(db);
  const modules = db.examRuns[run.id]?.modules ?? run.modules;
  const sessions = Object.entries(modules).flatMap(([stage, ref]) => {
    const s = db.sessions[ref!.sessionId] ?? saved?.sessions[ref!.sessionId];
    return s ? [{ stage, sessionId: s.id, status: s.status, startedAt: s.startedAt, deadlineAt: s.deadlineAt, elapsedMs: s.elapsedMs, currentIndex: s.currentIndex, responses: s.responses }] : [];
  });
  return JSON.stringify({ app: BACKUP_APP_ID, kind: "ascend.unsavedResponses", exportedAt: new Date().toISOString(), runId: run.id, examId: run.examId, sessions }, null, 2);
}

export type RestoreResult = { ok: true; db: DB; summary: Record<string, number> } | { ok: false; error: string };

export function parseBackup(json: string): RestoreResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }
  const res = backupSchema.safeParse(parsed);
  if (!res.success) return { ok: false, error: "Not an Ascend backup: " + res.error.issues[0]?.message };
  try {
    const db = migrate(res.data.data);
    const checked = backupDataSchema.safeParse(db);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      return { ok: false, error: `Invalid backup data at ${issue.path.join(".")}: ${issue.message}` };
    }
    for (const key of COLLECTIONS) {
      if (key === "settings" || key === "customSubskills") continue;
      for (const [id, record] of Object.entries(db[key])) {
        if (record.id !== id || Object.hasOwn(Object.prototype, id))
          return { ok: false, error: `Invalid record identifier in ${key}: ${id}` };
      }
    }
    for (const a of Object.values(db.attempts)) {
      const s = db.sessions[a.sessionId];
      if (a.id !== `${a.sessionId}:${a.questionId}` || s?.status !== "submitted" || !s.questionIds.includes(a.questionId) || !Object.hasOwn(db.questions, a.questionId))
        return { ok: false, error: `Attempt ${a.id} does not match a submitted session and question` };
    }
    const graph = validateAdaptiveGraph(db);
    if (graph.length) return { ok: false, error: `Inconsistent practice test data: ${graph[0]}` };
    const summary: Record<string, number> = {};
    for (const k of COLLECTIONS) if (k !== "settings") summary[k] = Object.keys(db[k]).length;
    return { ok: true, db, summary };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
