import { findDomain, findSkill, getDomain } from "./taxonomy";
import { hashString, normalizeText, uid } from "./ids";
import { acceptedKeys } from "./grading";
import {
  formatZodError,
  practiceSetInputSchema,
  vocabImportSchema,
  type PracticeSetInput,
  type QuestionInput,
} from "./schemas";
import type { DB, PracticeSet, Question, SourceType, VocabWord } from "./types";
import { newSrsState } from "./srs";
import type { z } from "zod";
import type { vocabItemSchema } from "./schemas";

export function questionContentKey(q: Question): string {
  return JSON.stringify([
    q.section, q.type, q.prompt.trim(), q.passage?.trim(), q.secondaryPassage?.trim(),
    q.options?.map((o) => o.text.trim()).sort(),
    q.table && [q.table.caption, q.table.headers, q.table.rows],
    q.graph && [q.graph.kind, q.graph.title, q.graph.xLabel, q.graph.yLabel, q.graph.series.map((s) => [s.name, s.points])],
  ]);
}

export function canReuseQuestion(a: Question, b: Question): boolean {
  return questionContentKey(a) === questionContentKey(b)
    && JSON.stringify(a.options) === JSON.stringify(b.options)
    && a.correctAnswer === b.correctAnswer
    && JSON.stringify([...(a.acceptedAnswers ?? [])].map((key) => a.type === "mcq" ? key.trim().toUpperCase() : key.trim()).sort())
      === JSON.stringify(b.acceptedAnswers ?? [])
    && a.gradingTolerance === b.gradingTolerance
    && a.skillId === b.skillId && a.subskill === b.subskill && a.difficulty === b.difficulty
    && a.explanation === b.explanation && a.alternativeSolution === b.alternativeSolution && a.desmosStrategy === b.desmosStrategy
    && JSON.stringify(a.vocabulary ?? []) === JSON.stringify(b.vocabulary ?? [])
    && (a.sourceType === "sample") === (b.sourceType === "sample");
}

function normalizeOptions(opts: QuestionInput["options"]): { id: string; text: string }[] | undefined {
  if (!opts) return undefined;
  return opts.map((o, i) => (typeof o === "string" ? { id: String.fromCharCode(65 + i), text: o } : { id: o.id.toUpperCase(), text: o.text }));
}

export interface ImportPreview {
  ok: boolean;
  errors: string[];
  warnings: string[];
  set?: PracticeSet;
  questions: Question[];
  /** Question ids already stored with identical content (will be reused). */
  reusedQuestionIds: string[];
  /** Question ids that collide with different existing content (blocks import). */
  conflictingQuestionIds: string[];
  /** New questions whose content matches an existing question under another id. */
  contentDuplicates: { id: string; existingId: string }[];
  setExists: boolean;
  difficulty: Record<string, number>;
  skills: Record<string, number>;
  hasAnswerKey: boolean;
  missingKeyCount: number;
}

function emptyPreview(errors: string[]): ImportPreview {
  return {
    ok: false,
    errors,
    warnings: [],
    questions: [],
    reusedQuestionIds: [],
    conflictingQuestionIds: [],
    contentDuplicates: [],
    setExists: false,
    difficulty: {},
    skills: {},
    hasAnswerKey: false,
    missingKeyCount: 0,
  };
}

export function sourceOf(input: Pick<PracticeSetInput, "source">): { name: string; type: SourceType } {
  if (typeof input.source === "string") {
    const n = input.source;
    const type: SourceType = /unofficial/i.test(n) ? "ai" : /official|college ?board|bluebook/i.test(n) ? "official" : /manual/i.test(n) ? "manual" : "ai";
    return { name: n, type };
  }
  return { name: input.source.name, type: input.source.type ?? "ai" };
}

/** Build a stored Question from validated input, resolving the official taxonomy. */
export function questionFromInput(
  qi: QuestionInput,
  where: string,
  ctx: { id: string; setIds: string[]; sourceName: string; sourceType: SourceType; now: string; examIds?: string[] },
): { question?: Question; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const domain = findDomain(qi.section, qi.domain);
  const skill = findSkill(qi.section, qi.skill);
  if (!skill) return { errors: [`${where}: unknown skill "${qi.skill}" for section ${qi.section}`], warnings };
  if (!domain) warnings.push(`${where}: domain "${qi.domain}" not recognized; using "${getDomain(skill.domainId)?.name}"`);
  else if (domain.id !== skill.domainId)
    warnings.push(`${where}: skill "${skill.name}" belongs to "${getDomain(skill.domainId)?.name}", not "${domain.name}"; corrected`);
  const options = normalizeOptions(qi.options);
  const key = qi.correctAnswer === undefined || qi.correctAnswer === null ? null : String(qi.correctAnswer).trim();
  if (qi.type === "spr" && options?.length) warnings.push(`${where}: numeric-response question has options; they will be ignored`);
  const q: Question = {
    id: ctx.id,
    setIds: ctx.setIds,
    section: qi.section,
    domainId: skill.domainId,
    skillId: skill.id,
    ...(qi.subskill ? { subskill: qi.subskill } : {}),
    difficulty: qi.difficulty,
    type: qi.type,
    ...(qi.passage ? { passage: qi.passage } : {}),
    ...(qi.secondaryPassage ? { secondaryPassage: qi.secondaryPassage } : {}),
    prompt: qi.prompt,
    ...(qi.type === "mcq" && options ? { options } : {}),
    correctAnswer: key && qi.type === "mcq" ? key.toUpperCase() : key,
    ...(qi.acceptedAnswers ? { acceptedAnswers: [...new Set(qi.acceptedAnswers.map((a) => qi.type === "mcq" ? String(a).trim().toUpperCase() : String(a).trim()))].sort() } : {}),
    ...(qi.gradingTolerance !== undefined ? { gradingTolerance: qi.gradingTolerance } : {}),
    ...(qi.explanation ? { explanation: qi.explanation } : {}),
    ...(qi.alternativeSolution ? { alternativeSolution: qi.alternativeSolution } : {}),
    ...(qi.desmosStrategy ? { desmosStrategy: qi.desmosStrategy } : {}),
    ...(qi.vocabulary?.length ? { vocabulary: qi.vocabulary } : {}),
    tags: qi.tags ?? [],
    ...(qi.table ? { table: qi.table } : {}),
    ...(qi.graph ? { graph: qi.graph } : {}),
    sourceName: ctx.sourceName,
    sourceType: ctx.sourceType,
    unofficial: ctx.sourceType !== "official",
    contentHash: "",
    createdAt: ctx.now,
    ...(ctx.examIds?.length ? { examIds: ctx.examIds } : {}),
  };
  return { question: { ...q, contentHash: hashString(questionContentKey(q)) }, errors, warnings };
}

/**
 * Validate and preview a practice set import without touching the database.
 * @param asCopy re-key the set and its questions with fresh ids (for intentional re-imports).
 */
export function previewPracticeSetImport(db: DB, raw: string, opts: { asCopy?: boolean; sample?: boolean } = {}): ImportPreview {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return emptyPreview([`Invalid JSON: ${(e as Error).message}`]);
  }
  const parsed = practiceSetInputSchema.safeParse(json);
  if (!parsed.success) return emptyPreview(formatZodError(parsed.error));
  const input = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];
  const source = sourceOf(input);
  const sourceType: SourceType = opts.sample ? "sample" : source.type;
  const suffix = opts.asCopy ? `~${uid().slice(0, 6)}` : "";
  const setId = input.id + suffix;
  const now = new Date().toISOString();

  const seen = new Set<string>();
  const questions: Question[] = [];
  input.questions.forEach((qi, idx) => {
    const where = `questions.${idx} (${qi.id})`;
    if (seen.has(qi.id)) errors.push(`${where}: duplicate question id within this file`);
    seen.add(qi.id);
    if (input.section !== "mixed" && qi.section !== input.section)
      warnings.push(`${where}: section ${qi.section} differs from set section ${input.section}`);
    const built = questionFromInput(qi, where, { id: qi.id + suffix, setIds: [setId], sourceName: source.name, sourceType, now });
    errors.push(...built.errors);
    warnings.push(...built.warnings);
    if (built.question) questions.push(built.question);
  });

  const reused: string[] = [];
  const conflicts: string[] = [];
  const contentDups: { id: string; existingId: string }[] = [];
  const byContent = new Map<string, string>();
  for (const ex of Object.values(db.questions)) byContent.set(questionContentKey(ex), ex.id);
  for (const q of questions) {
    const ex = db.questions[q.id];
    if (ex) {
      if (canReuseQuestion(ex, q)) reused.push(q.id);
      else conflicts.push(q.id);
    } else {
      const dup = byContent.get(questionContentKey(q));
      if (dup) contentDups.push({ id: q.id, existingId: dup });
    }
  }
  if (conflicts.length)
    errors.push(
      `${conflicts.length} question id(s) already exist with different content: ${conflicts.slice(0, 5).join(", ")}${conflicts.length > 5 ? "…" : ""}. Use "Import as copy" or rename ids.`,
    );
  const setExists = Boolean(db.sets[setId]);
  if (setExists) errors.push(`A practice set with id "${setId}" already exists. Use "Import as copy" to import it again.`);
  if (contentDups.length) warnings.push(`${contentDups.length} question(s) look identical to existing questions under different ids.`);

  const difficulty: Record<string, number> = {};
  const skills: Record<string, number> = {};
  let missingKey = 0;
  for (const q of questions) {
    difficulty[q.difficulty] = (difficulty[q.difficulty] ?? 0) + 1;
    skills[q.skillId] = (skills[q.skillId] ?? 0) + 1;
    if (acceptedKeys(q).length === 0) missingKey++;
  }
  if (missingKey) warnings.push(`${missingKey} question(s) have no answer key and will need external grading.`);

  const set: PracticeSet = {
    id: setId,
    title: input.title + (opts.asCopy ? " (copy)" : ""),
    description: input.description ?? "",
    section: input.section,
    mode: input.mode ?? (input.timeLimitMinutes ? "timed" : "topic"),
    timeLimitMinutes: input.timeLimitMinutes ?? null,
    sourceName: source.name,
    sourceType,
    questionIds: questions.map((q) => q.id),
    importedAt: now,
  };

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    set,
    questions,
    reusedQuestionIds: reused,
    conflictingQuestionIds: conflicts,
    contentDuplicates: contentDups,
    setExists,
    difficulty,
    skills,
    hasAnswerKey: missingKey === 0,
    missingKeyCount: missingKey,
  };
}

/** Apply a validated preview. Only adds data; never overwrites existing records. */
export function applyPracticeSetImport(db: DB, preview: ImportPreview): DB {
  if (!preview.ok || !preview.set) throw new Error("Cannot apply an invalid import");
  if (db.sets[preview.set.id]) throw new Error("Set already exists");
  const questions = { ...db.questions };
  for (const q of preview.questions) {
    const ex = questions[q.id];
    if (ex) {
      if (!canReuseQuestion(ex, q)) throw new Error(`Question id conflict: ${q.id}`);
      questions[q.id] = { ...ex, setIds: Array.from(new Set([...ex.setIds, preview.set.id])) };
    } else questions[q.id] = q;
  }
  return { ...db, questions, sets: { ...db.sets, [preview.set.id]: preview.set } };
}

// ---------- Vocabulary import ----------

type VocabItem = z.infer<typeof vocabItemSchema>;

export function vocabFromItem(item: VocabItem, now = new Date()): VocabWord {
  return {
    id: uid("w"),
    word: item.word.trim(),
    partOfSpeech: item.partOfSpeech ?? "",
    translationRu: item.translationRu ?? "",
    definition: item.definition ?? "",
    example: item.example ?? "",
    synonyms: item.synonyms ?? [],
    antonyms: item.antonyms ?? [],
    confusedWith: item.confusedWith ?? [],
    sourceQuestionId: item.sourceQuestionId ?? null,
    notes: item.notes ?? "",
    status: "unknown",
    srs: newSrsState(now),
    createdAt: now.toISOString(),
  };
}

export function findVocabByWord(db: DB, word: string): VocabWord | undefined {
  const n = normalizeText(word);
  return Object.values(db.vocab).find((w) => normalizeText(w.word) === n);
}

export interface VocabPreview {
  ok: boolean;
  errors: string[];
  newWords: VocabWord[];
  duplicates: string[];
}

export function previewVocabImport(db: DB, raw: string): VocabPreview {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, errors: [`Invalid JSON: ${(e as Error).message}`], newWords: [], duplicates: [] };
  }
  const parsed = vocabImportSchema.safeParse(json);
  if (!parsed.success) return { ok: false, errors: formatZodError(parsed.error), newWords: [], duplicates: [] };
  const items = Array.isArray(parsed.data) ? parsed.data : parsed.data.words;
  return mergeVocabItems(db, items);
}

export function mergeVocabItems(db: DB, items: VocabItem[]): VocabPreview {
  const seen = new Set<string>();
  const newWords: VocabWord[] = [];
  const duplicates: string[] = [];
  for (const it of items) {
    const key = normalizeText(it.word);
    if (seen.has(key) || findVocabByWord(db, key)) {
      duplicates.push(it.word);
      continue;
    }
    seen.add(key);
    newWords.push(vocabFromItem(it));
  }
  return { ok: true, errors: [], newWords, duplicates };
}

export function applyVocabImport(db: DB, preview: VocabPreview): DB {
  if (!preview.ok) throw new Error("Cannot apply an invalid vocabulary import");
  const vocab = { ...db.vocab };
  for (const w of preview.newWords) if (!findVocabByWord({ ...db, vocab }, w.word)) vocab[w.id] = w;
  return { ...db, vocab };
}
