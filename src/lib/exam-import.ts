import { DOMAIN_BLUEPRINT, EXAM_BLUEPRINT, missingSlots, operationalItems, resolveItem, SLOT_INFO, slotLabel, slotsFor } from "./exam";
import { canReuseQuestion, questionContentKey, questionFromInput, sourceOf } from "./importer";
import { acceptedKeys } from "./grading";
import {
  adaptiveExamInputSchema,
  adaptiveModuleInputSchema,
  formatZodError,
  type ExamHeaderInput,
  type ExamModuleInput,
} from "./schemas";
import { DOMAINS, type SectionId } from "./taxonomy";
import type { AdaptiveExam, DB, Difficulty, ExamItem, ExamModule, ModuleSlotId, Question, SourceType } from "./types";

export interface ModuleSummary {
  slot: ModuleSlotId;
  id: string;
  title: string;
  count: number;
  pretest: number;
  difficulty: Record<Difficulty, number>;
  domains: Record<string, number>;
  spr: number;
  /** Mean difficulty parameter of operational items (author or label estimates). */
  meanB: number;
  labelEstimated: number;
}

export interface RouteDistribution {
  section: SectionId;
  branch: "lower" | "higher";
  domains: { domainId: string; n: number; min: number; max: number }[];
}

export interface ExamImportPreview {
  ok: boolean;
  errors: string[];
  warnings: string[];
  kind: "exam" | "module" | null;
  exam?: AdaptiveExam;
  existing: boolean;
  questions: Question[];
  reusedQuestionIds: string[];
  modules: ModuleSummary[];
  missingSlots: ModuleSlotId[];
  routes: RouteDistribution[];
}

function fail(errors: string[], kind: ExamImportPreview["kind"] = null): ExamImportPreview {
  return { ok: false, errors, warnings: [], kind, existing: false, questions: [], reusedQuestionIds: [], modules: [], missingSlots: [], routes: [] };
}

const DIFFS: Difficulty[] = ["easy", "medium", "hard"];
const DIFF_RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };
/** Official R&W module order by domain (Technical Manual, Table 2.2). */
const RW_DOMAIN_ORDER = ["rw.craft-and-structure", "rw.information-and-ideas", "rw.standard-english-conventions", "rw.expression-of-ideas"];

/** Headers must match exactly (after normalization) for module files to join one exam, including routing. */
function sameHeader(a: ExamHeader, b: ExamHeader): boolean {
  return a.title === b.title && a.description === b.description && a.sourceName === b.sourceName && a.sourceType === b.sourceType
    && [...new Set(a.sections)].sort().join() === [...new Set(b.sections)].sort().join()
    && a.provenance.generator === b.provenance.generator && a.provenance.license === b.provenance.license
    && a.provenance.notes === b.provenance.notes
    && JSON.stringify(a.routing ?? null) === JSON.stringify(b.routing ?? null);
}

type ExamHeader = Omit<AdaptiveExam, "modules" | "createdAt">;

/**
 * Invariants of the assembled exam (all imported modules together), checked identically for a full
 * package, for each incremental module import, and again when a preview is applied:
 * no question id or content appears twice except a pretest item shared by the two module 2 forms
 * of a section, and the higher module 2 must be clearly harder than the lower one.
 */
export function assembledExamErrors(exam: AdaptiveExam, lookup: (id: string) => Question | undefined): string[] {
  const errors: string[] = [];
  const byId = new Map<string, { slot: ModuleSlotId; pretest: boolean }>();
  const byContent = new Map<string, { id: string; slot: ModuleSlotId }>();
  for (const m of Object.values(exam.modules)) {
    if (!m) continue;
    for (const item of m.items) {
      const prior = byId.get(item.questionId);
      if (prior) {
        const shared = prior.pretest && item.pretest && prior.slot !== m.slot && SLOT_INFO[prior.slot].section === m.section
          && SLOT_INFO[prior.slot].stage === 2 && SLOT_INFO[m.slot].stage === 2;
        if (!shared) errors.push(`${slotLabel(m.slot)}: question id ${item.questionId} is used more than once in this exam (also in ${slotLabel(prior.slot)})`);
        continue;
      }
      byId.set(item.questionId, { slot: m.slot, pretest: item.pretest });
      const q = lookup(item.questionId);
      if (!q) continue;
      const key = questionContentKey(q);
      const twin = byContent.get(key);
      if (twin) errors.push(`${slotLabel(m.slot)}: question ${item.questionId} has identical content to question ${twin.id} in ${slotLabel(twin.slot)}`);
      else byContent.set(key, { id: item.questionId, slot: m.slot });
    }
  }
  for (const section of exam.sections) {
    const slots = slotsFor(section);
    const lower = exam.modules[slots.lower];
    const higher = exam.modules[slots.higher];
    if (!lower || !higher) continue;
    const lb = summarize(lower, lookup).meanB;
    const hb = summarize(higher, lookup).meanB;
    if (hb < lb + 0.25)
      errors.push(`${section === "rw" ? "Reading and Writing" : "Math"}: the higher-difficulty module 2 must be clearly harder than the lower module (mean b ${hb.toFixed(2)} vs ${lb.toFixed(2)})`);
  }
  return errors;
}

/**
 * Validate an adaptive exam package (`ascend.adaptiveExam`) or a single module
 * (`ascend.adaptiveModule`) without touching the database. Modules accumulate into a draft
 * exam that can be started only when every module required for a scope is present.
 */
export function previewExamImport(db: DB, raw: string, opts: { sample?: boolean; now?: Date } = {}): ExamImportPreview {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return fail([`Invalid JSON: ${(e as Error).message}`]);
  }
  const kindValue = json && typeof json === "object" ? (json as { kind?: unknown }).kind : undefined;
  let header: ExamHeaderInput;
  let moduleInputs: ExamModuleInput[];
  let kind: "exam" | "module";
  if (kindValue === "ascend.adaptiveExam") {
    const parsed = adaptiveExamInputSchema.safeParse(json);
    if (!parsed.success) return fail(formatZodError(parsed.error), "exam");
    const { modules, schemaVersion: _v, kind: _k, ...h } = parsed.data;
    void _v;
    void _k;
    header = h;
    moduleInputs = modules;
    kind = "exam";
  } else if (kindValue === "ascend.adaptiveModule") {
    const parsed = adaptiveModuleInputSchema.safeParse(json);
    if (!parsed.success) return fail(formatZodError(parsed.error), "module");
    header = parsed.data.exam;
    moduleInputs = [parsed.data.module];
    kind = "module";
  } else {
    return fail([`kind must be "ascend.adaptiveExam" (full package) or "ascend.adaptiveModule" (one module).${json && typeof json === "object" && "questions" in json ? " This looks like a practice set; import it under Practice sets." : ""}`]);
  }

  const now = (opts.now ?? new Date()).toISOString();
  const errors: string[] = [];
  const warnings: string[] = [];
  const source = sourceOf(header);
  const sourceType: SourceType = opts.sample ? "sample" : source.type;
  const sections = [...new Set(header.sections)];
  const incoming: ExamHeader = {
    id: header.id,
    title: header.title,
    description: header.description ?? "",
    sourceName: source.name,
    sourceType,
    sections,
    provenance: header.provenance ?? {},
    ...(header.routing ? { routing: header.routing } : {}),
  };
  const existing = Object.hasOwn(db.adaptiveExams, header.id) ? db.adaptiveExams[header.id] : undefined;
  if (existing && !sameHeader(existing, incoming))
    errors.push(`An exam with id "${header.id}" already exists with a different title, description, source, sections, provenance or routing. Module files for one exam must repeat the same "exam" header.`);

  const placed = new Map<string, { slot: ModuleSlotId; pretest: boolean }>();
  for (const m of Object.values(existing?.modules ?? {})) for (const i of m!.items) placed.set(i.questionId, { slot: m!.slot, pretest: i.pretest });
  const existingModuleIds = new Set(Object.values(existing?.modules ?? {}).map((m) => m!.id));
  const seenSlots = new Set<ModuleSlotId>();
  const seenModuleIds = new Set<string>();
  const byContent = new Map<string, string>();
  for (const q of Object.values(db.questions)) byContent.set(questionContentKey(q), q.id);

  const questions: Question[] = [];
  const reused: string[] = [];
  const newModules: ExamModule[] = [];
  const built = new Map<string, Question>();

  moduleInputs.forEach((mi, index) => {
    const where = `modules.${index} (${mi.slot})`;
    const info = SLOT_INFO[mi.slot];
    const blueprint = EXAM_BLUEPRINT[info.section];
    if (!sections.includes(info.section)) errors.push(`${where}: slot belongs to section "${info.section}", which is not listed in "sections"`);
    if (seenSlots.has(mi.slot)) errors.push(`${where}: slot appears more than once in this file`);
    seenSlots.add(mi.slot);
    if (existing?.modules[mi.slot]) errors.push(`${where}: ${slotLabel(mi.slot)} was already imported for this exam. Imports never overwrite modules.`);
    if (seenModuleIds.has(mi.id) || existingModuleIds.has(mi.id)) errors.push(`${where}: module id "${mi.id}" is not unique within the exam`);
    seenModuleIds.add(mi.id);
    if (mi.questions.length !== blueprint.questions)
      errors.push(`${where}: ${slotLabel(mi.slot)} must have exactly ${blueprint.questions} questions (found ${mi.questions.length})`);
    const pretest = mi.questions.filter((q) => q.pretest).length;
    if (pretest !== blueprint.pretest)
      errors.push(`${where}: exactly ${blueprint.pretest} questions must be designated "pretest": true (found ${pretest})`);

    const items: ExamItem[] = [];
    mi.questions.forEach((qi, qIndex) => {
      const qWhere = `${where}.questions.${qIndex} (${qi.id})`;
      if (qi.section !== info.section) errors.push(`${qWhere}: section "${qi.section}" does not match module section "${info.section}"`);
      // The two module 2 forms of a section may share their stage-two pretest items.
      const prior = placed.get(qi.id);
      const sharedPretest = Boolean(prior && qi.pretest && prior.pretest && prior.slot !== mi.slot
        && SLOT_INFO[prior.slot].section === info.section && SLOT_INFO[prior.slot].stage === 2 && info.stage === 2);
      placed.set(qi.id, { slot: mi.slot, pretest: Boolean(qi.pretest) });
      if (info.section === "rw" && qi.type !== "mcq") errors.push(`${qWhere}: Reading and Writing questions must be multiple choice`);
      if (qi.type === "mcq" && qi.options?.length !== 4) errors.push(`${qWhere}: multiple-choice questions must have exactly 4 options (A–D)`);
      const result = questionFromInput(qi, qWhere, { id: qi.id, setIds: [], sourceName: source.name, sourceType, now, examIds: [header.id] });
      errors.push(...result.errors);
      warnings.push(...result.warnings);
      const q = result.question;
      if (!q) return;
      if (acceptedKeys(q).length === 0) errors.push(`${qWhere}: an answer key is required (routing and scoring grade automatically)`);
      const key = questionContentKey(q);
      const sibling = built.get(q.id);
      if (sharedPretest && sibling && !canReuseQuestion(sibling, q)) errors.push(`${qWhere}: shared pretest question differs between the module 2 forms`);
      if (qi.irt?.source === "calibrated" && !qi.irt.note?.trim())
        errors.push(`${qWhere}: calibrated parameters need a "note" describing the calibration dataset`);
      if (qi.irt && q.type === "spr" && qi.irt.c > 0) warnings.push(`${qWhere}: guessing parameter c > 0 on a student-produced response question`);
      const ex = Object.hasOwn(db.questions, q.id) ? db.questions[q.id] : undefined;
      if (sharedPretest && sibling) {
        // Already collected from the other module 2 form in this file.
      } else if (ex) {
        if (canReuseQuestion(ex, q)) {
          reused.push(q.id);
          const sets = ex.setIds.map((id) => db.sets[id]?.title ?? id);
          if (sets.length)
            warnings.push(`${qWhere}: already in practice set ${sets.map((t) => `“${t}”`).join(", ")}; it stays visible there and the student may have seen it`);
        } else errors.push(`${qWhere}: question id already exists with different content. Rename the id.`);
      } else {
        const dup = byContent.get(key);
        if (dup) warnings.push(`${qWhere}: looks identical to existing question ${dup}; it may have been seen in practice`);
        questions.push(q);
      }
      built.set(q.id, q);
      items.push({
        questionId: q.id,
        pretest: Boolean(qi.pretest),
        ...(qi.irt ? { irt: { a: qi.irt.a, b: qi.irt.b, c: qi.irt.c, source: qi.irt.source ?? "estimated", ...(qi.irt.note ? { note: qi.irt.note } : {}) } } : {}),
      });
    });
    const misplaced = items.map((it, i) => (it.pretest && (i < 2 || i >= items.length - 2) ? i + 1 : 0)).filter(Boolean);
    if (misplaced.length) warnings.push(`${where}: pretest question(s) at position ${misplaced.join(", ")}; on the Digital SAT they never occupy the first or last two positions of a module`);
    const order = items.map((it) => built.get(it.questionId)).filter((q): q is Question => Boolean(q));
    if (info.section === "rw") {
      const rank = (q: Question) => RW_DOMAIN_ORDER.indexOf(q.domainId);
      if (order.some((q, i) => i > 0 && rank(q) < rank(order[i - 1])))
        warnings.push(`${where}: Reading and Writing questions are not in the official domain order (Craft and Structure, Information and Ideas, Standard English Conventions, Expression of Ideas)`);
    } else if (order.some((q, i) => i > 0 && DIFF_RANK[q.difficulty] < DIFF_RANK[order[i - 1].difficulty]))
      warnings.push(`${where}: Math questions are not arranged from easiest to hardest`);
    const withIrt = items.filter((i) => i.irt).length;
    if (withIrt > 0 && withIrt < items.length)
      warnings.push(`${where}: ${items.length - withIrt} question(s) have no "irt" parameters and will use difficulty-label estimates`);
    newModules.push({ id: mi.id, slot: mi.slot, section: info.section, title: mi.title ?? slotLabel(mi.slot), items, importedAt: now });
  });

  const lookup = (id: string) => built.get(id) ?? db.questions[id];
  const summaries = newModules.map((m) => summarize(m, lookup));
  for (const s of summaries) {
    const where = slotLabel(s.slot);
    const levels = DIFFS.filter((d) => s.difficulty[d] > 0);
    if (s.count && levels.length < 2) errors.push(`${where}: operational questions use a single difficulty level; every module needs a mixture`);
    const n = s.count - s.pretest;
    if (SLOT_INFO[s.slot].stage === 1 && n && DIFFS.some((d) => s.difficulty[d] / n < 0.15))
      warnings.push(`${where}: module 1 should contain a broad mix; each difficulty level is under 15% of operational questions`);
    const section = SLOT_INFO[s.slot].section;
    const missing = DOMAINS.filter((d) => d.section === section && !s.domains[d.id]);
    if (missing.length) warnings.push(`${where}: no operational questions from ${missing.map((d) => d.name).join(", ")}`);
    if (section === "math" && n && (s.spr === 0 || s.spr / n > 0.4))
      warnings.push(`${where}: ${s.spr} student-produced response question(s); the Digital SAT uses roughly one quarter`);
  }

  const modules = { ...existing?.modules, ...Object.fromEntries(newModules.map((m) => [m.slot, m])) };
  const exam: AdaptiveExam = existing ? { ...existing, modules } : { ...incoming, modules, createdAt: now };

  errors.push(...assembledExamErrors(exam, lookup));
  const routes: RouteDistribution[] = [];
  for (const section of sections) {
    const slots = slotsFor(section);
    const stage1 = exam.modules[slots.stage1];
    const lower = exam.modules[slots.lower];
    const higher = exam.modules[slots.higher];
    if (!stage1) continue;
    // SAT assembly: the two module 2 forms bracket module 1 in difficulty.
    const s1b = summarize(stage1, lookup).meanB;
    const name = section === "rw" ? "Reading and Writing" : "Math";
    if (lower && summarize(lower, lookup).meanB >= s1b) warnings.push(`${name}: the lower-difficulty module 2 is not easier than module 1 (mean b ${summarize(lower, lookup).meanB.toFixed(2)} vs ${s1b.toFixed(2)})`);
    if (higher && summarize(higher, lookup).meanB <= s1b) warnings.push(`${name}: the higher-difficulty module 2 is not harder than module 1 (mean b ${summarize(higher, lookup).meanB.toFixed(2)} vs ${s1b.toFixed(2)})`);
    for (const [branch, m] of [["lower", lower], ["higher", higher]] as const) {
      if (!m) continue;
      const counts: Record<string, number> = {};
      for (const item of [...operationalItems(stage1), ...operationalItems(m)]) {
        const q = lookup(item.questionId);
        if (q) counts[q.domainId] = (counts[q.domainId] ?? 0) + 1;
      }
      const domains = DOMAINS.filter((d) => d.section === section).map((d) => ({ domainId: d.id, n: counts[d.id] ?? 0, ...DOMAIN_BLUEPRINT[d.id] }));
      routes.push({ section, branch, domains });
      const off = domains.filter((d) => d.n < d.min || d.n > d.max);
      if (off.length)
        warnings.push(`Module 1 + ${branch} module 2: ${off.map((d) => `${DOMAINS.find((x) => x.id === d.domainId)?.name} has ${d.n} (College Board range ${d.min}–${d.max})`).join("; ")}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    kind,
    exam,
    existing: Boolean(existing),
    questions,
    reusedQuestionIds: reused,
    modules: summaries,
    missingSlots: missingSlots(exam),
    routes,
  };
}

export function summarize(m: ExamModule, lookup: (id: string) => Question | undefined): ModuleSummary {
  const difficulty: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  const domains: Record<string, number> = {};
  let spr = 0;
  let sumB = 0;
  let labelEstimated = 0;
  let n = 0;
  for (const item of operationalItems(m)) {
    const q = lookup(item.questionId);
    if (!q) continue;
    n++;
    difficulty[q.difficulty]++;
    domains[q.domainId] = (domains[q.domainId] ?? 0) + 1;
    if (q.type === "spr") spr++;
    const r = resolveItem(item, q);
    sumB += r.params.b;
    if (r.fromLabel) labelEstimated++;
  }
  return {
    slot: m.slot, id: m.id, title: m.title, count: m.items.length, pretest: m.items.length - operationalItems(m).length,
    difficulty, domains, spr, meanB: n ? sumB / n : 0, labelEstimated,
  };
}

/** Apply a validated preview atomically. Adds data only; throws instead of overwriting. */
export function applyExamImport(db: DB, preview: ExamImportPreview): DB {
  if (!preview.ok || !preview.exam) throw new Error("Cannot apply an invalid exam import");
  const incoming = preview.exam;
  const current = db.adaptiveExams[incoming.id];
  const added = preview.modules.map((m) => m.slot);
  if (current) {
    for (const slot of added) if (current.modules[slot]) throw new Error(`Module ${slot} already exists`);
    if (!sameHeader(current, incoming)) throw new Error("The exam header does not match the imported draft");
  } else if (preview.existing) throw new Error("The exam changed since the preview");
  const exam: AdaptiveExam = current
    ? { ...current, modules: { ...current.modules, ...Object.fromEntries(added.map((s) => [s, incoming.modules[s]])) } }
    : incoming;
  const questions = { ...db.questions };
  for (const q of preview.questions) {
    if (questions[q.id]) throw new Error(`Question id conflict: ${q.id}`);
    questions[q.id] = q;
  }
  for (const id of preview.reusedQuestionIds) {
    const ex = questions[id];
    if (!ex) throw new Error(`Question ${id} is missing`);
    questions[id] = { ...ex, examIds: [...new Set([...(ex.examIds ?? []), exam.id])] };
  }
  // Re-check the assembled exam against current data: a stale preview may predate other modules.
  const problems = assembledExamErrors(exam, (id) => questions[id]);
  if (problems.length) throw new Error(problems[0]);
  return { ...db, questions, adaptiveExams: { ...db.adaptiveExams, [exam.id]: exam } };
}
