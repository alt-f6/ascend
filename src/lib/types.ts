import type { SectionId } from "./taxonomy";

export type Difficulty = "easy" | "medium" | "hard";
export type QuestionType = "mcq" | "spr";
export type Confidence = "confident" | "unsure" | "guessed";
export type SetMode = "topic" | "mixed" | "diagnostic" | "timed" | "learning";
export type SourceType = "ai" | "official" | "manual" | "sample" | "other";

export interface QuestionTable {
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface QuestionGraph {
  kind: "line" | "scatter";
  title?: string;
  xLabel?: string;
  yLabel?: string;
  series: { name: string; points: [number, number][] }[];
}

export interface QuestionVocab {
  word: string;
  partOfSpeech?: string;
  translationRu?: string;
  definition?: string;
  example?: string;
}

export interface Question {
  id: string;
  setIds: string[];
  section: SectionId;
  domainId: string;
  skillId: string;
  subskill?: string;
  difficulty: Difficulty;
  type: QuestionType;
  passage?: string;
  secondaryPassage?: string;
  prompt: string;
  options?: { id: string; text: string }[];
  /** null = no answer key provided (requires external grading). */
  correctAnswer: string | null;
  acceptedAnswers?: string[];
  gradingTolerance?: number;
  explanation?: string;
  alternativeSolution?: string;
  desmosStrategy?: string;
  vocabulary?: QuestionVocab[];
  tags: string[];
  table?: QuestionTable;
  graph?: QuestionGraph;
  sourceName: string;
  sourceType: SourceType;
  unofficial: boolean;
  contentHash: string;
  createdAt: string;
  invalidated?: { at: string; reason: string };
  ambiguous?: { at: string; note: string };
  /** History of answer-key corrections. The latest entry is authoritative. */
  keyCorrections?: { at: string; previous: string | null; next: string; note: string }[];
  tutorExplanation?: string;
}

export interface PracticeSet {
  id: string;
  title: string;
  description: string;
  section: SectionId | "mixed";
  mode: SetMode;
  timeLimitMinutes: number | null;
  sourceName: string;
  sourceType: SourceType;
  questionIds: string[];
  importedAt: string;
  /** Ad-hoc sets generated in-app (custom/mistake review). */
  generated?: boolean;
}

export interface QuestionResponse {
  answer: string | null;
  eliminated: string[];
  marked: boolean;
  confidence: Confidence | null;
  timeMs: number;
  flaggedWords: string[];
  /** Learning mode only: explanation/answer revealed before submitting (counts as hint). */
  revealed?: boolean;
}

export type SessionKind = "set" | "custom" | "mistakes";

export interface Session {
  id: string;
  setId: string | null;
  kind: SessionKind;
  title: string;
  mode: SetMode;
  questionIds: string[];
  timeLimitMs: number | null;
  deadlineAt: number | null; // Wall-clock milliseconds since the Unix epoch
  status: "in_progress" | "submitted";
  startedAt: string;
  submittedAt?: string;
  autoSubmitted?: boolean;
  elapsedMs: number; // Active study time only
  currentIndex: number;
  responses: Record<string, QuestionResponse>;
}

export type GradeSource = "auto" | "manual" | "tutor" | "ungraded";

export interface Attempt {
  id: string;
  sessionId: string;
  questionId: string;
  answer: string | null;
  /** null = ungraded (no answer key). */
  correct: boolean | null;
  skipped: boolean;
  timeMs: number;
  confidence: Confidence | null;
  /** True when the question had been attempted before this attempt. */
  previouslySeen: boolean;
  hintsUsed: boolean;
  mode: SetMode;
  kind: SessionKind;
  createdAt: string;
  gradeSource: GradeSource;
  /** Preserved original grade when a correction is applied. */
  originalCorrect?: boolean | null;
  regrades?: { at: string; from: boolean | null; to: boolean | null; source: GradeSource; note?: string }[];
}

export const ERROR_TYPES = [
  "knowledge_gap",
  "vocabulary_gap",
  "misreading",
  "sign_error",
  "arithmetic_error",
  "incorrect_reasoning",
  "time_management",
  "inefficient_method",
  "desmos_misuse",
  "guessing",
  "invalid_question",
  "other",
] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];

export const ERROR_LABELS: Record<ErrorType, string> = {
  knowledge_gap: "Knowledge gap",
  vocabulary_gap: "Vocabulary gap",
  misreading: "Misreading",
  sign_error: "Sign error",
  arithmetic_error: "Arithmetic error",
  incorrect_reasoning: "Incorrect reasoning",
  time_management: "Time management",
  inefficient_method: "Inefficient method",
  desmos_misuse: "Incorrect Desmos usage",
  guessing: "Guessing",
  invalid_question: "Invalid question",
  other: "Other",
};

export type MistakeStatus = "unreviewed" | "learning" | "ready" | "resolved";
export const MISTAKE_STATUS_LABELS: Record<MistakeStatus, string> = {
  unreviewed: "Unreviewed",
  learning: "Learning",
  ready: "Ready for retest",
  resolved: "Resolved",
};

export interface MistakeEntry {
  id: string;
  questionId: string;
  attemptIds: string[];
  reason: "incorrect" | "skipped" | "guessed" | "ungraded";
  errorType: ErrorType | null;
  rootCause: string;
  notes: string;
  status: MistakeStatus;
  nextReviewAt: string;
  createdAt: string;
  updatedAt: string;
  retests: { at: string; attemptId: string; correct: boolean; confidence: Confidence | null }[];
}

export type VocabStatus = "unknown" | "learning" | "reviewing" | "mastered";
export type ReviewGrade = "again" | "hard" | "good" | "easy";
export type FlashMode = "en_meaning" | "ru_en" | "def_word" | "cloze" | "context";

export interface SrsState {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  due: string;
  lastReviewedAt: string | null;
}

export interface VocabWord {
  id: string;
  word: string;
  partOfSpeech: string;
  translationRu: string;
  definition: string;
  example: string;
  synonyms: string[];
  antonyms: string[];
  confusedWith: string[];
  sourceQuestionId: string | null;
  notes: string;
  status: VocabStatus;
  srs: SrsState;
  createdAt: string;
}

export interface VocabReview {
  id: string;
  wordId: string;
  at: string;
  grade: ReviewGrade;
  mode: FlashMode;
  durationMs: number;
}

export type NoteKind = "note" | "formula" | "shortcut" | "desmos" | "explanation" | "common_mistake";
export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  note: "Note",
  formula: "Formula card",
  shortcut: "SAT shortcut",
  desmos: "Desmos strategy",
  explanation: "Personal explanation",
  common_mistake: "Common mistake",
};

export interface NotebookEntry {
  id: string;
  title: string;
  body: string;
  kind: NoteKind;
  section: SectionId | null;
  domainId: string | null;
  skillId: string | null;
  folder: string;
  tags: string[];
  favorite: boolean;
  linkedQuestionIds: string[];
  linkedMistakeIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type TaskType = "practice" | "mistakes" | "vocabulary" | "theory" | "full_test" | "rest";
export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  practice: "Practice set",
  mistakes: "Mistake review",
  vocabulary: "Vocabulary",
  theory: "Theory",
  full_test: "Full practice test",
  rest: "Rest",
};

export interface StudyTask {
  id: string;
  date: string; // YYYY-MM-DD (local)
  title: string;
  type: TaskType;
  durationMin: number;
  status: "todo" | "done" | "skipped";
  priority: "high" | "medium" | "low";
  link: string | null;
  auto: boolean;
  reason?: string;
}

export interface ExamRecord {
  id: string;
  date: string;
  type: "official" | "bluebook" | "other";
  total: number;
  math: number;
  rw: number;
  testNumber: string;
  notes: string;
  previouslySeen: boolean;
  officialTiming: boolean;
}

export interface LearningNote {
  id: string;
  skillId: string;
  subskill?: string;
  note: string;
  needsRetest: boolean;
}

export interface HistoricalResult {
  id: string;
  label: string;
  skillId: string;
  subskill?: string;
  correct: number;
  total: number;
  minutes: number;
  verified: boolean;
  note: string;
}

export interface Settings {
  examDate: string; // YYYY-MM-DD
  officialScores: { total: number; math: number; rw: number };
  targets: { total: number; math: number; rw: number };
  dailyStudyMinutes: number;
  dailyQuestionGoal: number;
  dailyNewWords: number;
  theme: "dark" | "light";
  practiceTheme: "dark" | "light";
  sidebarCollapsed: boolean;
}

export interface DB {
  schemaVersion: number;
  settings: Settings;
  sets: Record<string, PracticeSet>;
  questions: Record<string, Question>;
  sessions: Record<string, Session>;
  attempts: Record<string, Attempt>;
  mistakes: Record<string, MistakeEntry>;
  vocab: Record<string, VocabWord>;
  vocabReviews: Record<string, VocabReview>;
  notes: Record<string, NotebookEntry>;
  tasks: Record<string, StudyTask>;
  exams: Record<string, ExamRecord>;
  learningNotes: Record<string, LearningNote>;
  historical: Record<string, HistoricalResult>;
  customSubskills: Record<string, string[]>;
}

export type Collection = Exclude<keyof DB, "schemaVersion">;
