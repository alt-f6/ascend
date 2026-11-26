import { acceptedKeys, effectiveKey, gradeAnswer, validAnswerKey } from "./grading";
import { formatDuration, uid } from "./ids";
import { formatZodError, tutorReviewSchema, PRACTICE_SET_SCHEMA_VERSION, TUTOR_REVIEW_SCHEMA_VERSION, type TutorReviewInput } from "./schemas";
import { attemptCorrectness, attemptId, confidenceLabel, correctAnswerKey, examElapsedMs, invalidateQuestion, manualGrade, sessionAttempts } from "./session";
import { domainLabel, SECTION_NAMES, skillLabel } from "./taxonomy";
import { mergeVocabItems, applyVocabImport } from "./importer";
import type { DB, Session } from "./types";
import { ERROR_LABELS } from "./types";

/** Full plain-text session report, self-contained so a tutor can verify grading. */
export function buildTutorReport(db: DB, sessionId: string, opts: { footer?: boolean } = {}): string {
  const s = db.sessions[sessionId];
  if (!s || s.status !== "submitted") return "";
  // Adaptive modules stay sealed until the whole test is finished.
  if (s.examRunId && db.examRuns[s.examRunId]?.status !== "completed") return "";
  const L: string[] = [];
  const atts = sessionAttempts(db, s.id);
  const graded = atts.filter((a) => attemptCorrectness(a) !== null && db.questions[a.questionId] && !db.questions[a.questionId].invalidated);
  const correct = graded.filter((a) => attemptCorrectness(a) === true).length;
  L.push(`# Ascend practice report — ${s.title}`);
  L.push(`Session ID: ${s.id}`);
  L.push(`Mode: ${s.mode}${s.timeLimitMs ? ` (timed, limit ${formatDuration(s.timeLimitMs)})` : " (untimed)"}`);
  L.push(`Started: ${s.startedAt}${s.submittedAt ? ` · Submitted: ${s.submittedAt}` : ""}${s.autoSubmitted ? " (auto-submitted at time limit)" : ""}`);
  L.push(`Total active time: ${formatDuration(s.elapsedMs)}`);
  const examElapsed = examElapsedMs(s);
  if (examElapsed !== null) L.push(`Exam elapsed time: ${formatDuration(examElapsed)}`);
  L.push(`Recorded score: ${correct}/${graded.length} graded questions`);
  L.push(`Note: questions marked "unofficial" were AI-generated and may contain defects. Please verify every answer key.`);
  L.push("");
  [...new Set(s.questionIds)].forEach((qid, i) => {
    const q = db.questions[qid];
    const a = db.attempts[attemptId(s.id, qid)];
    const r = s.responses[qid];
    if (!q) return;
    L.push(`## Question ${i + 1} — id: ${q.id}`);
    L.push(
      `Section: ${SECTION_NAMES[q.section]} · Domain: ${domainLabel(q.domainId)} · Skill: ${skillLabel(q.skillId)}${q.subskill ? ` · Subskill: ${q.subskill}` : ""} · Difficulty: ${q.difficulty}`,
    );
    L.push(`Type: ${q.type === "mcq" ? "Multiple choice" : "Student-produced response"} · Source: ${q.sourceName}${q.unofficial ? " (unofficial)" : ""}`);
    if (q.invalidated) L.push(`⚠ INVALIDATED by student: ${q.invalidated.reason}`);
    if (q.ambiguous) L.push(`⚠ Flagged as ambiguous: ${q.ambiguous.note}`);
    if (q.passage) L.push("", "Passage:", q.passage);
    if (q.secondaryPassage) L.push("", "Text 2:", q.secondaryPassage);
    if (q.table) {
      L.push("", `Table${q.table.caption ? `: ${q.table.caption}` : ""}`);
      L.push(`| ${q.table.headers.join(" | ")} |`);
      for (const row of q.table.rows) L.push(`| ${row.join(" | ")} |`);
    }
    if (q.graph) L.push("", `Graph data: ${JSON.stringify(q.graph)}`);
    L.push("", "Prompt:", q.prompt);
    if (q.options) {
      L.push("");
      for (const o of q.options) L.push(`${o.id}) ${o.text}`);
    }
    L.push("");
    L.push(`Student answer: ${a?.answer ?? "(skipped)"}`);
    const keys = acceptedKeys(q);
    L.push(`Answer key: ${keys.length ? keys.join(" or ") : "(none provided — please grade)"}`);
    if (q.gradingTolerance !== undefined) L.push(`Numeric grading tolerance: ±${q.gradingTolerance}`);
    if (q.keyCorrections?.length) L.push(`Key corrected by student from ${q.keyCorrections[0].previous ?? "none"} to ${effectiveKey(q)}`);
    const status = q.invalidated ? "INVALIDATED" : !a ? "not recorded" : a.skipped ? "SKIPPED" : a.correct === null ? "UNGRADED" : a.correct ? "CORRECT" : "INCORRECT";
    L.push(`Status: ${status}${a?.gradeSource && a.gradeSource !== "auto" ? ` (grade source: ${a.gradeSource})` : ""}`);
    L.push(`Time spent: ${formatDuration(r?.timeMs ?? 0)} · Confidence: ${confidenceLabel(r?.confidence ?? null)}${r?.marked ? " · Marked for review" : ""}${r?.revealed ? " · Explanation revealed before answering" : ""}`);
    if (r?.eliminated.length) L.push(`Eliminated options: ${r.eliminated.join(", ")}`);
    if (r?.flaggedWords.length) L.push(`Flagged unfamiliar words: ${r.flaggedWords.join(", ")}`);
    if (q.explanation) L.push("", "Provided explanation:", q.explanation);
    if (q.alternativeSolution) L.push("", "Alternative solution:", q.alternativeSolution);
    if (q.desmosStrategy) L.push("", "Desmos strategy:", q.desmosStrategy);
    const m = Object.values(db.mistakes).find((x) => x.questionId === qid);
    if (m) {
      if (m.errorType) L.push(`Student error classification: ${ERROR_LABELS[m.errorType]}`);
      if (m.rootCause) L.push(`Root cause: ${m.rootCause}`);
      if (m.notes) L.push(`Personal notes: ${m.notes}`);
    }
    L.push("");
  });
  if (opts.footer !== false) {
    L.push("---");
    L.push(
      `To send grades back, reply with JSON matching schema "ascend.tutorReview" v${TUTOR_REVIEW_SCHEMA_VERSION} (see Ascend → Import → Tutor review). Use sessionId "${s.id}" and the question ids above.`,
    );
  }
  return L.join("\n");
}

export const TUTOR_REVIEW_EXAMPLE = {
  schemaVersion: TUTOR_REVIEW_SCHEMA_VERSION,
  kind: "ascend.tutorReview",
  sessionId: "s_xxxxxxxx",
  summary: "Optional overall feedback.",
  grades: [
    {
      questionId: "q1",
      correct: false,
      correctAnswer: "B",
      explanation: "Why B is correct…",
      errorType: "sign_error",
      rootCause: "Distributed −2 incorrectly",
      notes: "Re-derive slope signs before choosing.",
    },
  ],
  vocabulary: [{ word: "ubiquitous", partOfSpeech: "adjective", translationRu: "вездесущий", definition: "present everywhere" }],
};

/** A review targets one submitted session, or every module session of a completed adaptive test. */
function reviewScope(db: DB, r: TutorReviewInput): { title: string; sessions: Session[] } | { error: string } {
  if (r.examRunId !== undefined) {
    const run = Object.hasOwn(db.examRuns, r.examRunId) ? db.examRuns[r.examRunId] : undefined;
    if (!run) return { error: `Practice test ${r.examRunId} not found` };
    if (run.status !== "completed") return { error: "This practice test has not been completed yet" };
    const sessions = Object.values(run.modules).map((m) => db.sessions[m!.sessionId]).filter((x): x is Session => x?.status === "submitted");
    if (!sessions.length) return { error: "This practice test has no submitted modules" };
    return { title: run.title, sessions };
  }
  const s = Object.hasOwn(db.sessions, r.sessionId!) ? db.sessions[r.sessionId!] : undefined;
  if (!s) return { error: `Session ${r.sessionId} not found` };
  if (s.status !== "submitted") return { error: "Session has not been submitted yet" };
  if (s.examRunId && db.examRuns[s.examRunId]?.status !== "completed") return { error: "Answers stay hidden until the whole practice test is completed" };
  return { title: s.title, sessions: [s] };
}

export interface TutorApplyResult {
  ok: boolean;
  errors: string[];
  db?: DB;
  changes: string[];
}

export function applyTutorReview(db: DB, raw: string, now = new Date()): TutorApplyResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, errors: [`Invalid JSON: ${(e as Error).message}`], changes: [] };
  }
  const parsed = tutorReviewSchema.safeParse(json);
  if (!parsed.success) return { ok: false, errors: formatZodError(parsed.error), changes: [] };
  const r = parsed.data;
  const scope = reviewScope(db, r);
  if ("error" in scope) return { ok: false, errors: [scope.error], changes: [] };
  const { title, sessions } = scope;
  const sessionFor = (qid: string) => sessions.find((x) => x.questionIds.includes(qid));
  const allQuestionIds = sessions.flatMap((x) => x.questionIds);
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const g of r.grades) {
    const s = sessionFor(g.questionId) ?? sessions[0];
    const aid = attemptId(s.id, g.questionId);
    const q = Object.hasOwn(db.questions, g.questionId) ? db.questions[g.questionId] : undefined;
    const a = db.attempts[aid];
    if (!s.questionIds.includes(g.questionId) || !q || a?.questionId !== g.questionId || a.sessionId !== s.id) {
      errors.push(`Question ${g.questionId} has no recorded attempt in this session`);
      continue;
    }
    if (seen.has(g.questionId)) errors.push(`Duplicate review for question ${g.questionId}`);
    seen.add(g.questionId);
    if (g.correct && a.skipped) errors.push(`Skipped question ${g.questionId} cannot be marked correct`);
    if (g.correctAnswer !== undefined) {
      const key = validAnswerKey(q, String(g.correctAnswer));
      if (key === null) errors.push(`Invalid answer key for question ${g.questionId}`);
      else if (g.correct !== undefined && key !== effectiveKey(q)) {
        const corrected = { ...q, keyCorrections: [{ at: "", previous: null, next: key, note: "" }] };
        if (gradeAnswer(corrected, a.answer).correct !== g.correct)
          errors.push(`Grade and corrected answer key disagree for question ${g.questionId}`);
      }
    }
  }
  for (const item of r.vocabulary ?? []) {
    if (item.sourceQuestionId && (!allQuestionIds.includes(item.sourceQuestionId) || !Object.hasOwn(db.questions, item.sourceQuestionId)))
      errors.push(`Vocabulary source question ${item.sourceQuestionId} is outside this session`);
  }
  if (errors.length > 0) return { ok: false, errors, changes: [] };
  const changes: string[] = [];
  let next = db;
  for (const g of r.grades) {
    const aid = attemptId(sessionFor(g.questionId)!.id, g.questionId);
    if (g.invalidate) {
      next = invalidateQuestion(next, g.questionId, g.invalidReason ?? "Invalidated by tutor review", now);
      changes.push(`Invalidated ${g.questionId}`);
      continue;
    }
    if (g.correctAnswer !== undefined) {
      const k = String(g.correctAnswer);
      const corrected = correctAnswerKey(next, g.questionId, k, "Set by AI tutor review", now, "tutor");
      if (corrected !== next) {
        next = corrected;
        changes.push(`Answer key for ${g.questionId} set to ${k}`);
      }
    }
    if (g.correct !== undefined) {
      const a = next.attempts[aid];
      if (a && !a.skipped && a.correct !== g.correct) {
        const graded = manualGrade(next, aid, g.correct, "AI tutor review", now, "tutor");
        next = graded;
        changes.push(`Graded ${g.questionId} as ${g.correct ? "correct" : "incorrect"}`);
      }
    }
    if (g.explanation) {
      const q = next.questions[g.questionId];
      if (q) next = { ...next, questions: { ...next.questions, [q.id]: { ...q, tutorExplanation: g.explanation } } };
      changes.push(`Tutor explanation added for ${g.questionId}`);
    }
    if (g.errorType || g.rootCause || g.notes) {
      const m = Object.values(next.mistakes).find((x) => x.questionId === g.questionId);
      if (m) {
        next = {
          ...next,
          mistakes: {
            ...next.mistakes,
            [m.id]: {
              ...m,
              errorType: g.errorType ?? m.errorType,
              rootCause: g.rootCause ?? m.rootCause,
              notes: g.notes ? (m.notes ? `${m.notes}\n[Tutor] ${g.notes}` : `[Tutor] ${g.notes}`) : m.notes,
              updatedAt: now.toISOString(),
            },
          },
        };
        changes.push(`Mistake classification updated for ${g.questionId}`);
      }
    }
  }
  if (r.vocabulary?.length) {
    const vp = mergeVocabItems(next, r.vocabulary);
    next = applyVocabImport(next, vp);
    changes.push(`${vp.newWords.length} vocabulary word(s) added${vp.duplicates.length ? `, ${vp.duplicates.length} duplicate(s) skipped` : ""}`);
  }
  if (r.summary) {
    const id = uid("n");
    const iso = now.toISOString();
    next = {
      ...next,
      notes: {
        ...next.notes,
        [id]: {
          id,
          title: `Tutor feedback — ${title}`,
          body: r.summary,
          kind: "explanation",
          section: null,
          domainId: null,
          skillId: null,
          folder: "Tutor feedback",
          tags: ["tutor"],
          favorite: false,
          linkedQuestionIds: allQuestionIds,
          linkedMistakeIds: [],
          createdAt: iso,
          updatedAt: iso,
        },
      },
    };
    changes.push("Tutor summary saved to Notebook");
  }
  return { ok: true, errors: [], db: next, changes };
}

export const PRACTICE_SET_EXAMPLE = {
  schemaVersion: PRACTICE_SET_SCHEMA_VERSION,
  id: "claude-linear-fns-001",
  title: "Linear Functions — Perpendicular & Parallel",
  description: "Targeted set on slope relationships.",
  section: "math",
  mode: "topic",
  timeLimitMinutes: 12,
  source: { type: "ai", name: "Claude" },
  questions: [
    {
      id: "claude-lf-001",
      section: "math",
      domain: "Algebra",
      skill: "Linear functions",
      subskill: "Perpendicular Lines",
      difficulty: "medium",
      type: "mcq",
      prompt: "Line $\\ell$ has equation $y = -\\frac{2}{3}x + 4$. Which equation represents a line perpendicular to $\\ell$?",
      options: [
        { id: "A", text: "$y = -\\frac{3}{2}x + 1$" },
        { id: "B", text: "$y = \\frac{3}{2}x - 2$" },
        { id: "C", text: "$y = \\frac{2}{3}x + 4$" },
        { id: "D", text: "$y = -\\frac{2}{3}x - 1$" },
      ],
      correctAnswer: "B",
      explanation: "Perpendicular slopes are negative reciprocals: $-\\frac{2}{3} \\to \\frac{3}{2}$.",
      alternativeSolution: "Check that the product of slopes is $-1$.",
      desmosStrategy: "Graph both lines and confirm a right angle at the intersection.",
      tags: ["sign-check"],
    },
    {
      id: "claude-lf-002",
      section: "math",
      domain: "Algebra",
      skill: "Linear functions",
      subskill: "Slope",
      difficulty: "hard",
      type: "spr",
      prompt: "A line passes through $(2, 7)$ and $(5, 12)$. What is its slope?",
      correctAnswer: "5/3",
      acceptedAnswers: ["1.666", "1.667"],
      explanation: "$m = \\frac{12-7}{5-2} = \\frac{5}{3}$.",
    },
  ],
};

export function buildGenerationPrompt(): string {
  return `You are generating Digital SAT practice questions for the Ascend app.

Return ONLY valid JSON (no markdown fences) matching this format (schemaVersion ${PRACTICE_SET_SCHEMA_VERSION}):

${JSON.stringify(PRACTICE_SET_EXAMPLE, null, 2)}

Rules:
- "section": "math" or "rw" (or "mixed" at the set level).
- "domain" and "skill" must use official College Board Digital SAT names, e.g. Algebra → "Linear functions", "Systems of two linear equations"; Craft and Structure → "Words in Context".
- "subskill" is free text (e.g. "No Solution", "Perpendicular Lines").
- "difficulty": easy | medium | hard. "type": "mcq" (4 options A–D) or "spr" (numeric answer).
- Use LaTeX inside $...$ for math. Escape backslashes in JSON ("\\\\frac").
- For "spr", give an exact numeric "correctAnswer" and optionally "acceptedAnswers". Make sure a valid response fits in five characters, or six with a minus sign. Use "gradingTolerance" only when the question explicitly specifies precision.
- Every question needs a unique "id", an "explanation", and where useful "alternativeSolution" and "desmosStrategy".
- Reading & Writing questions put the text in "passage" (and "secondaryPassage" for cross-text) and the question in "prompt".
- Optional "vocabulary": [{ "word", "partOfSpeech", "translationRu", "definition", "example" }] for difficult words in the passage.
- Optional "table": { "caption", "headers": [...], "rows": [[...]] } and "graph": { "kind": "line"|"scatter", "series": [{ "name", "points": [[x,y],...] }] }.
- Match real SAT style, length, and difficulty. Verify every answer key twice.`;
}
