"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertTriangle, Ban, BookPlus, Check, ChevronDown, KeyRound, RotateCcw, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { mutate } from "@/lib/store";
import { acceptedKeys, effectiveKey, validAnswerKey } from "@/lib/grading";
import { formatDuration } from "@/lib/ids";
import { addAttemptToMistakes, confidenceLabel, correctAnswerKey, invalidateQuestion, manualGrade, restoreQuestion } from "@/lib/session";
import { startCustomSession } from "@/lib/actions";
import { findVocabByWord, vocabFromItem } from "@/lib/importer";
import { domainLabel, skillLabel } from "@/lib/taxonomy";
import { ERROR_LABELS, ERROR_TYPES, type Attempt, type DB, type ErrorType, type Question, type QuestionResponse } from "@/lib/types";
import { MathText } from "./math-text";
import { OptionRow, Stimulus, type OptionState } from "./question-view";
import { Chip, DifficultyChip } from "./bits";

export function StatusChip({ a, q }: { a: Attempt | undefined; q: Question }) {
  if (q.invalidated) return <Chip tone="muted">Invalidated</Chip>;
  if (!a) return <Chip>Not recorded</Chip>;
  if (a.skipped) return <Chip tone="muted">Skipped</Chip>;
  if (a.correct === null) return <Chip tone="warning">Ungraded</Chip>;
  if (a.correct) return <Chip tone="success">Correct</Chip>;
  return <Chip tone="error">Incorrect</Chip>;
}

function SubBlock({ title, text }: { title: string; text?: string }) {
  if (!text) return null;
  return (
    <div className="rounded-md border border-border bg-elevated/40 p-3">
      <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{title}</div>
      <MathText block text={text} className="text-sm leading-relaxed" />
    </div>
  );
}

export function QuestionReview({
  db,
  q,
  a,
  r,
  index,
  defaultOpen = false,
  badge,
}: {
  db: DB;
  q: Question;
  a: Attempt | undefined;
  r: QuestionResponse | undefined;
  index: number;
  defaultOpen?: boolean;
  /** Extra label shown next to the status (e.g. unscored pretest). */
  badge?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [dialog, setDialog] = useState<null | "key" | "invalid" | "ambiguous" | "vocab">(null);
  const [field, setField] = useState("");
  const [field2, setField2] = useState("");
  const mistake = Object.values(db.mistakes).find((m) => m.questionId === q.id);
  const keys = acceptedKeys(q);
  const editedKey = validAnswerKey(q, field);
  const iso = () => new Date().toISOString();

  const optState = (oid: string): OptionState => {
    const chosen = a?.answer?.toUpperCase() === oid;
    if (chosen) {
      if (q.invalidated || a.correct === null) return "selected";
      return a.correct ? "correct" : "wrong";
    }
    if (!q.invalidated && keys.includes(oid)) return "key";
    return "default";
  };

  const updateMistake = (patch: Partial<{ errorType: ErrorType | null; rootCause: string; notes: string }>) => {
    if (!mistake) return;
    mutate((d) => ({ ...d, mistakes: { ...d.mistakes, [mistake.id]: { ...d.mistakes[mistake.id], ...patch, updatedAt: iso() } } }));
  };

  const retry = () => {
    const id = startCustomSession({ title: `Retry — Q${index + 1}`, questionIds: [q.id], mode: "learning", kind: "custom", timeLimitMinutes: null });
    if (id) router.push(`/practice/${id}`);
  };

  return (
    <div className={cn("rounded-lg border border-border bg-card", q.invalidated && "opacity-70")}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg" aria-expanded={open}>
        <span className="tnum flex size-7 shrink-0 items-center justify-center rounded bg-muted text-xs font-semibold">{index + 1}</span>
        <StatusChip a={a} q={q} />
        {badge}
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{skillLabel(q.skillId)}{q.subskill ? ` · ${q.subskill}` : ""}</span>
        <span className="hidden sm:flex items-center gap-2">
          <DifficultyChip d={q.difficulty} />
          <span className="tnum text-xs text-muted-foreground w-14 text-right">{formatDuration(a?.timeMs ?? r?.timeMs ?? 0)}</span>
          {a?.confidence && <Chip tone={a.confidence === "guessed" ? "error" : a.confidence === "unsure" ? "warning" : undefined}>{confidenceLabel(a.confidence)}</Chip>}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-border px-4 py-4">
          <div className="flex flex-wrap gap-1.5 text-xs">
            <Chip>{domainLabel(q.domainId)}</Chip>
            <Chip>{skillLabel(q.skillId)}</Chip>
            {q.subskill && <Chip>{q.subskill}</Chip>}
            <DifficultyChip d={q.difficulty} />
            <Chip>{q.sourceName}</Chip>
            {q.unofficial && <Chip tone="warning">Unofficial</Chip>}
            {q.ambiguous && <Chip tone="warning">Flagged ambiguous</Chip>}
            {q.keyCorrections?.length ? <Chip tone="brand">Key corrected</Chip> : null}
            {a?.gradeSource === "manual" || a?.gradeSource === "tutor" ? <Chip tone="brand">Regraded ({a.gradeSource})</Chip> : null}
            {a?.previouslySeen && <Chip>Seen before</Chip>}
            {a?.hintsUsed && <Chip>Hint used</Chip>}
          </div>
          {q.invalidated && (
            <div className="rounded-md border border-border bg-muted p-2 text-xs">Invalidated: {q.invalidated.reason}. Excluded from mastery and analytics.</div>
          )}
          <Stimulus q={q} className="rounded-md border border-border p-4" />
          <MathText block text={q.prompt} className="text-[15px] leading-relaxed" />
          {q.type === "mcq" ? (
            <div className="flex flex-col gap-2">
              {(q.options ?? []).map((o) => (
                <OptionRow key={o.id} id={o.id} text={o.text} state={optState(o.id)} disabled />
              ))}
            </div>
          ) : null}
          <div className="grid gap-2 text-sm sm:grid-cols-4">
            <div className="rounded-md border border-border p-2">
              <div className="text-[11px] text-muted-foreground">Your answer</div>
              <div className="tnum font-medium">{a?.answer ? <MathText text={q.type === "spr" ? `$${a.answer}$` : a.answer} /> : "—"}</div>
            </div>
            <div className="rounded-md border border-border p-2">
              <div className="text-[11px] text-muted-foreground">Correct answer</div>
              <div className="tnum font-medium">{keys.length ? keys.join(" or ") : "No key"}</div>
            </div>
            <div className="rounded-md border border-border p-2">
              <div className="text-[11px] text-muted-foreground">Time spent</div>
              <div className="tnum font-medium">{formatDuration(a?.timeMs ?? 0)}</div>
            </div>
            <div className="rounded-md border border-border p-2">
              <div className="text-[11px] text-muted-foreground">Confidence</div>
              <div className="font-medium">{confidenceLabel(a?.confidence ?? null)}</div>
            </div>
          </div>
          {a?.originalCorrect !== undefined && (
            <div className="text-xs text-muted-foreground">
              Original grade: {a.originalCorrect === null ? "ungraded" : a.originalCorrect ? "correct" : "incorrect"} · {a.regrades?.length} correction(s) recorded.
            </div>
          )}
          <SubBlock title="Explanation" text={q.explanation} />
          <SubBlock title="Tutor explanation" text={q.tutorExplanation} />
          <SubBlock title="Alternative solution" text={q.alternativeSolution} />
          <SubBlock title="Desmos strategy" text={q.desmosStrategy} />
          {!q.explanation && !q.tutorExplanation && <div className="text-xs text-muted-foreground">No explanation provided. Use “Copy for AI Tutor” to get one.</div>}

          {r?.flaggedWords.length ? <div className="text-xs text-muted-foreground">Flagged words: {r.flaggedWords.join(", ")}</div> : null}

          {/* Error classification */}
          {mistake ? (
            <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
              <div>
                <label className="text-[11px] text-muted-foreground">Error classification</label>
                <Select value={mistake.errorType ?? ""} onValueChange={(v) => updateMistake({ errorType: v as ErrorType })}>
                  <SelectTrigger className="mt-1 w-full">
                    <SelectValue placeholder="Classify this mistake…" />
                  </SelectTrigger>
                  <SelectContent>
                    {ERROR_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {ERROR_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-[11px] text-muted-foreground">Root cause</label>
                <Input className="mt-1" defaultValue={mistake.rootCause} onBlur={(e) => updateMistake({ rootCause: e.target.value })} placeholder="What exactly went wrong?" />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] text-muted-foreground">Personal notes</label>
                <Textarea className="mt-1" rows={2} defaultValue={mistake.notes} onBlur={(e) => updateMistake({ notes: e.target.value })} placeholder="What will you do differently?" />
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={retry} disabled={Boolean(q.invalidated)}>
              <RotateCcw /> Retry question
            </Button>
            {a && !mistake && !q.invalidated && q.sourceType !== "sample" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  mutate((d) => addAttemptToMistakes(d, a.id));
                  toast.success("Added to Mistake Journal");
                }}
              >
                <BookPlus /> Add to mistakes{a.correct && a.confidence === "guessed" ? " (guessed)" : ""}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => { setField(""); setField2(""); setDialog("vocab"); }}>
              <BookPlus /> Add vocabulary word
            </Button>
            {a && !a.skipped && a.correct !== null && !q.invalidated && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  mutate((d) => manualGrade(d, a.id, !a.correct, "Manual override"));
                  toast.success(`Marked as ${!a.correct ? "correct" : "incorrect"} (original preserved)`);
                }}
              >
                {a.correct ? <X /> : <Check />} Mark as {a.correct ? "incorrect" : "correct"}
              </Button>
            )}
            {a && !a.skipped && a.correct === null && !q.invalidated && (
              <>
                <Button size="sm" variant="ghost" onClick={() => mutate((d) => manualGrade(d, a.id, true, "Manual grade"))}>
                  <Check /> Grade correct
                </Button>
                <Button size="sm" variant="ghost" onClick={() => mutate((d) => manualGrade(d, a.id, false, "Manual grade"))}>
                  <X /> Grade incorrect
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" onClick={() => { setField(keys[0] ?? ""); setField2(""); setDialog("key"); }}>
              <KeyRound /> Correct answer key
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setField(q.ambiguous?.note ?? ""); setDialog("ambiguous"); }}>
              <AlertTriangle /> Flag ambiguous
            </Button>
            {q.invalidated ? (
              <Button size="sm" variant="ghost" onClick={() => mutate((d) => restoreQuestion(d, q.id))}>
                <Undo2 /> Restore question
              </Button>
            ) : (
              <Button size="sm" variant="ghost" className="text-error" onClick={() => { setField(""); setDialog("invalid"); }}>
                <Ban /> Invalidate
              </Button>
            )}
          </div>
        </div>
      )}

      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          {dialog === "key" && (
            <>
              <DialogHeader>
                <DialogTitle>Correct the answer key</DialogTitle>
                <DialogDescription>
                  All attempts on this question are regraded. Original grades and the previous key are preserved in history.
                </DialogDescription>
              </DialogHeader>
              <Input value={field} onChange={(e) => setField(e.target.value)} placeholder={q.type === "mcq" ? "A, B, C or D" : "e.g. 5/3"} />
              <Input value={field2} onChange={(e) => setField2(e.target.value)} placeholder="Reason (optional)" />
              <DialogFooter>
                <Button
                  disabled={editedKey === null || (editedKey === effectiveKey(q) && keys.length < 2)}
                  onClick={() => {
                    mutate((d) => correctAnswerKey(d, q.id, field, field2 || "Manual correction"));
                    toast.success("Answer key corrected and attempts regraded");
                    setDialog(null);
                  }}
                >
                  Save correction
                </Button>
              </DialogFooter>
            </>
          )}
          {dialog === "invalid" && (
            <>
              <DialogHeader>
                <DialogTitle>Invalidate this question?</DialogTitle>
                <DialogDescription>Use for defective AI-generated questions. It will be excluded from mastery and analytics. Attempt history is kept, and you can restore it later.</DialogDescription>
              </DialogHeader>
              <Input value={field} onChange={(e) => setField(e.target.value)} placeholder="Reason (e.g. two correct choices)" />
              <DialogFooter>
                <Button
                  variant="destructive"
                  disabled={!field.trim()}
                  onClick={() => {
                    mutate((d) => invalidateQuestion(d, q.id, field.trim()));
                    toast.success("Question invalidated");
                    setDialog(null);
                  }}
                >
                  Invalidate
                </Button>
              </DialogFooter>
            </>
          )}
          {dialog === "ambiguous" && (
            <>
              <DialogHeader>
                <DialogTitle>Flag as ambiguous</DialogTitle>
                <DialogDescription>The flag is included in the AI tutor export so it can be checked.</DialogDescription>
              </DialogHeader>
              <Textarea value={field} onChange={(e) => setField(e.target.value)} placeholder="What is ambiguous?" />
              <DialogFooter>
                {q.ambiguous && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      mutate((d) => {
                        const { ambiguous: _a, ...rest } = d.questions[q.id];
                        void _a;
                        return { ...d, questions: { ...d.questions, [q.id]: rest } };
                      });
                      setDialog(null);
                    }}
                  >
                    Remove flag
                  </Button>
                )}
                <Button
                  disabled={!field.trim()}
                  onClick={() => {
                    mutate((d) => ({ ...d, questions: { ...d.questions, [q.id]: { ...d.questions[q.id], ambiguous: { at: iso(), note: field.trim() } } } }));
                    setDialog(null);
                  }}
                >
                  Save flag
                </Button>
              </DialogFooter>
            </>
          )}
          {dialog === "vocab" && (
            <VocabQuickAdd
              db={db}
              suggestions={[...(r?.flaggedWords ?? []), ...(q.vocabulary ?? []).map((v) => v.word)]}
              questionId={q.id}
              onDone={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function VocabQuickAdd({ db, suggestions, questionId, onDone }: { db: DB; suggestions: string[]; questionId: string | null; onDone: () => void }) {
  const [word, setWord] = useState(suggestions[0] ?? "");
  const [ru, setRu] = useState("");
  const [def, setDef] = useState("");
  const q = questionId ? db.questions[questionId] : undefined;
  const known = q?.vocabulary?.find((v) => v.word.toLowerCase() === word.trim().toLowerCase());
  const dup = word.trim() ? findVocabByWord(db, word) : undefined;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Add vocabulary word</DialogTitle>
        <DialogDescription>Linked to this question as its source.</DialogDescription>
      </DialogHeader>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {Array.from(new Set(suggestions)).map((s) => (
            <button key={s} onClick={() => setWord(s)} className={cn("rounded border px-1.5 py-0.5 text-xs", s === word ? "border-brand text-brand" : "border-border text-muted-foreground")}>
              {s}
            </button>
          ))}
        </div>
      )}
      <Input value={word} onChange={(e) => setWord(e.target.value)} placeholder="Word" />
      <Input value={ru} onChange={(e) => setRu(e.target.value)} placeholder={known?.translationRu ?? "Russian translation (optional)"} />
      <Textarea value={def} onChange={(e) => setDef(e.target.value)} placeholder={known?.definition ?? "English definition (optional)"} rows={2} />
      {dup && <div className="text-xs text-warning">“{dup.word}” is already in your vocabulary.</div>}
      <DialogFooter>
        <Button
          disabled={!word.trim() || Boolean(dup)}
          onClick={() => {
            const w = vocabFromItem({
              word: word.trim(),
              translationRu: ru || known?.translationRu,
              definition: def || known?.definition,
              partOfSpeech: known?.partOfSpeech,
              example: known?.example,
              sourceQuestionId: questionId ?? undefined,
            });
            mutate((d) => (findVocabByWord(d, w.word) ? d : { ...d, vocab: { ...d.vocab, [w.id]: w } }));
            toast.success(`Added “${w.word}”`);
            onDone();
          }}
        >
          Add word
        </Button>
      </DialogFooter>
    </>
  );
}
