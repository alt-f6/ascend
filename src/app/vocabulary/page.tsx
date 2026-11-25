"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Pencil, Star, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Chip, Empty, Page, PageHeader, Panel, ProgressBar, Stat } from "@/components/bits";
import { getDB, mutate, useDB } from "@/lib/store";
import { isDue, recordVocabReview, vocabReviewQueue } from "@/lib/srs";
import { findVocabByWord, vocabFromItem } from "@/lib/importer";
import { vocabCounts } from "@/lib/analytics";
import { formatDate } from "@/lib/ids";
import type { FlashMode, ReviewGrade, VocabStatus, VocabWord } from "@/lib/types";
import { cn } from "@/lib/utils";

const MODES: { id: FlashMode; label: string }[] = [
  { id: "en_meaning", label: "English → meaning" },
  { id: "ru_en", label: "Russian → English" },
  { id: "def_word", label: "Definition → word" },
  { id: "cloze", label: "Fill in the blank" },
  { id: "context", label: "Context recognition" },
];

const STATUS_LABEL: Record<VocabStatus, string> = { unknown: "Unknown", learning: "Learning", reviewing: "Reviewing", mastered: "Mastered" };

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function modeAvailable(w: VocabWord, m: FlashMode): boolean {
  if (m === "ru_en") return Boolean(w.translationRu);
  if (m === "def_word") return Boolean(w.definition);
  if (m === "cloze" || m === "context") return Boolean(w.example && new RegExp(escapeRe(w.word.slice(0, Math.max(3, w.word.length - 2))), "i").test(w.example));
  return true;
}

function Card({ w, mode, revealed }: { w: VocabWord; mode: FlashMode; revealed: boolean }) {
  const blanked = w.example.replace(new RegExp(`\\b${escapeRe(w.word.slice(0, Math.max(3, w.word.length - 2)))}\\w*`, "gi"), "_____");
  const highlighted = w.example.split(new RegExp(`(\\b${escapeRe(w.word.slice(0, Math.max(3, w.word.length - 2)))}\\w*)`, "gi"));
  const front =
    mode === "en_meaning" ? (
      <div className="text-3xl font-semibold tracking-tight">{w.word}</div>
    ) : mode === "ru_en" ? (
      <div className="text-2xl font-medium">{w.translationRu}</div>
    ) : mode === "def_word" ? (
      <div className="text-lg">{w.definition}</div>
    ) : mode === "cloze" ? (
      <div className="passage text-lg">{blanked}</div>
    ) : (
      <div className="passage text-lg">
        {highlighted.map((p, i) => (i % 2 === 1 ? <mark key={i} className="rounded bg-brand/20 px-0.5 text-foreground">{p}</mark> : <span key={i}>{p}</span>))}
        <div className="mt-3 text-xs font-sans text-muted-foreground">What does the highlighted word mean here?</div>
      </div>
    );
  return (
    <div className="flex min-h-72 flex-col items-center justify-center gap-6 rounded-xl border border-border bg-card p-8 text-center">
      {front}
      {revealed && (
        <div className="w-full max-w-lg space-y-2 border-t border-border pt-5 text-left text-sm">
          <div className="flex items-baseline gap-2">
            <span className="text-xl font-semibold">{w.word}</span>
            {w.partOfSpeech && <span className="text-xs italic text-muted-foreground">{w.partOfSpeech}</span>}
          </div>
          {w.translationRu && <div className="text-base">{w.translationRu}</div>}
          {w.definition && <div className="text-muted-foreground">{w.definition}</div>}
          {w.example && mode !== "cloze" && mode !== "context" && <div className="passage text-sm italic text-muted-foreground">“{w.example}”</div>}
          {(w.synonyms.length > 0 || w.antonyms.length > 0) && (
            <div className="text-xs text-muted-foreground">
              {w.synonyms.length > 0 && <>Synonyms: {w.synonyms.join(", ")}. </>}
              {w.antonyms.length > 0 && <>Antonyms: {w.antonyms.join(", ")}.</>}
            </div>
          )}
          {w.confusedWith.length > 0 && <div className="text-xs text-warning">Don’t confuse with: {w.confusedWith.join(", ")}</div>}
          {w.notes && <div className="text-xs">{w.notes}</div>}
        </div>
      )}
    </div>
  );
}

function Review() {
  const db = useDB()!;
  const [mode, setMode] = useState<FlashMode | "mixed">("mixed");
  const [revealed, setRevealed] = useState(false);
  const [queue, setQueue] = useState<string[]>(() => vocabReviewQueue(db));
  const [done, setDone] = useState(0);
  const shownAt = useRef(0);
  const currentId = queue[0];
  const w = currentId ? db.vocab[currentId] : undefined;

  const effectiveMode: FlashMode = useMemo(() => {
    if (!w) return "en_meaning";
    if (mode !== "mixed") return modeAvailable(w, mode) ? mode : "en_meaning";
    const avail = MODES.map((m) => m.id).filter((m) => modeAvailable(w, m));
    return avail[(w.srs.reps + w.word.length) % avail.length];
  }, [w, mode]);

  useEffect(() => {
    shownAt.current = performance.now();
  }, [currentId]);

  const grade = (g: ReviewGrade) => {
    if (!w) return;
    const previous = getDB();
    const durationMs = Math.max(0, Math.min(120_000, Math.round(performance.now() - shownAt.current)));
    const next = mutate((d) => recordVocabReview(d, w.id, g, effectiveMode, durationMs));
    if (next && next !== previous) setDone((x) => x + 1);
    setRevealed(false);
    setQueue((qq) => qq[0] === w.id ? qq.slice(1) : qq);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest("input, textarea, [contenteditable=true]")) return;
      if (!w) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        grade((["again", "hard", "good", "easy"] as const)[Number(e.key) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (Object.keys(db.vocab).length === 0)
    return (
      <Empty
        icon={BookOpen}
        title="Your vocabulary deck is empty"
        description="Add words manually, flag them during Reading & Writing practice, or import a JSON list extracted by an AI assistant."
        action={
          <Button asChild variant="outline">
            <Link href="/import?tab=vocab">
              <Upload /> Import vocabulary
            </Link>
          </Button>
        }
      />
    );

  if (!w)
    return (
      <Empty
        title={done ? `Session complete — ${done} review(s)` : "Nothing due right now"}
        description="New words are introduced up to your daily goal. Come back when reviews are due."
        action={
          <Button
            variant="outline"
            onClick={() => {
              setQueue(vocabReviewQueue(getDB()!));
            }}
          >
            Check again
          </Button>
        }
      />
    );

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {[{ id: "mixed" as const, label: "Mixed" }, ...MODES].map((m) => (
            <button key={m.id} onClick={() => setMode(m.id)} className={cn("rounded border px-2 py-1 text-xs", mode === m.id ? "border-brand text-brand" : "border-border text-muted-foreground")}>
              {m.label}
            </button>
          ))}
        </div>
        <span className="tnum text-xs text-muted-foreground">
          {done} done · {queue.length} left
        </span>
      </div>
      <ProgressBar value={done / Math.max(1, done + queue.length)} className="mb-3" />
      <Card w={w} mode={effectiveMode} revealed={revealed} />
      <div className="mt-2 text-center text-[11px] text-muted-foreground">
        {MODES.find((m) => m.id === effectiveMode)?.label} · {w.srs.lastReviewedAt ? `interval ${w.srs.intervalDays}d` : "new word"}
      </div>
      <div className="mt-4">
        {!revealed ? (
          <Button className="w-full" size="lg" onClick={() => setRevealed(true)}>
            Show answer <span className="ml-1 text-xs opacity-60">Space</span>
          </Button>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ["again", "Again", "border-error/40 text-error"],
                ["hard", "Hard", "border-warning/40 text-warning"],
                ["good", "Good", "border-success/40 text-success"],
                ["easy", "Easy", "border-brand/40 text-brand"],
              ] as const
            ).map(([g, l, c], i) => (
              <Button key={g} variant="outline" size="lg" className={c} onClick={() => grade(g)}>
                {l} <span className="ml-1 text-xs opacity-60">{i + 1}</span>
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function WordForm({ initial, onSave }: { initial?: VocabWord; onSave: (w: Partial<VocabWord> & { word: string }) => void }) {
  const [f, setF] = useState({
    word: initial?.word ?? "",
    partOfSpeech: initial?.partOfSpeech ?? "",
    translationRu: initial?.translationRu ?? "",
    definition: initial?.definition ?? "",
    example: initial?.example ?? "",
    synonyms: initial?.synonyms.join(", ") ?? "",
    antonyms: initial?.antonyms.join(", ") ?? "",
    confusedWith: initial?.confusedWith.join(", ") ?? "",
    notes: initial?.notes ?? "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const db = useDB()!;
  const dup = f.word.trim() ? findVocabByWord(db, f.word) : undefined;
  const isDup = Boolean(dup && dup.id !== initial?.id);
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!f.word.trim() || isDup) return;
        onSave({ ...f, word: f.word.trim(), synonyms: list(f.synonyms), antonyms: list(f.antonyms), confusedWith: list(f.confusedWith) });
      }}
    >
      <label className="text-xs text-muted-foreground">Word *<Input value={f.word} onChange={set("word")} className="mt-1" required /></label>
      <label className="text-xs text-muted-foreground">Part of speech<Input value={f.partOfSpeech} onChange={set("partOfSpeech")} className="mt-1" placeholder="adjective" /></label>
      <label className="text-xs text-muted-foreground">Russian translation<Input value={f.translationRu} onChange={set("translationRu")} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground">English definition<Input value={f.definition} onChange={set("definition")} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground sm:col-span-2">Example sentence<Textarea value={f.example} onChange={set("example")} className="mt-1" rows={2} /></label>
      <label className="text-xs text-muted-foreground">Synonyms (comma-separated)<Input value={f.synonyms} onChange={set("synonyms")} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground">Antonyms<Input value={f.antonyms} onChange={set("antonyms")} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground">Commonly confused with<Input value={f.confusedWith} onChange={set("confusedWith")} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground">Personal notes<Input value={f.notes} onChange={set("notes")} className="mt-1" /></label>
      {isDup && <div className="text-xs text-warning sm:col-span-2">“{dup!.word}” already exists in your vocabulary.</div>}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={!f.word.trim() || isDup}>{initial ? "Save changes" : "Add word"}</Button>
      </div>
    </form>
  );
}

function WordList() {
  const db = useDB()!;
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<VocabStatus | "all" | "difficult" | "due">("all");
  const [editing, setEditing] = useState<VocabWord | null>(null);
  const [deleting, setDeleting] = useState<VocabWord | null>(null);
  const [now] = useState(() => new Date());
  const words = Object.values(db.vocab)
    .filter((w) => {
      if (status === "difficult") return w.srs.lapses >= 2 || (w.srs.lastReviewedAt && w.srs.ease < 2);
      if (status === "due") return w.srs.lastReviewedAt && isDue(w.srs, now);
      return status === "all" || w.status === status;
    })
    .filter((w) => !q || `${w.word} ${w.translationRu} ${w.definition}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.word.localeCompare(b.word));
  const reviewsByWord = useMemo(() => {
    const m: Record<string, { n: number; ok: number }> = {};
    for (const r of Object.values(db.vocabReviews)) {
      m[r.wordId] ??= { n: 0, ok: 0 };
      m[r.wordId].n++;
      if (r.grade !== "again") m[r.wordId].ok++;
    }
    return m;
  }, [db.vocabReviews]);
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search words, translations, definitions…" className="h-8 w-72 text-xs" />
        <div className="flex items-center gap-0.5 rounded-md border border-border p-0.5 text-xs">
          {(["all", "due", "unknown", "learning", "reviewing", "mastered", "difficult"] as const).map((s) => (
            <button key={s} onClick={() => setStatus(s)} className={cn("rounded px-2 py-1 capitalize", status === s ? "bg-muted text-foreground" : "text-muted-foreground")}>
              {s}
            </button>
          ))}
        </div>
      </div>
      {words.length === 0 ? (
        <Empty title="No words match" />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Word</th>
                <th className="px-2 py-2 font-medium">Russian</th>
                <th className="px-2 py-2 font-medium">Definition</th>
                <th className="px-2 py-2 font-medium">Status</th>
                <th className="px-2 py-2 font-medium">Recall</th>
                <th className="px-2 py-2 font-medium">Next</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {words.map((w) => {
                const rv = reviewsByWord[w.id];
                return (
                  <tr key={w.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2">
                      <div className="font-medium">{w.word}</div>
                      <div className="text-[11px] text-muted-foreground">{w.partOfSpeech}{w.sourceQuestionId ? " · from question" : ""}</div>
                    </td>
                    <td className="px-2 text-muted-foreground">{w.translationRu || "—"}</td>
                    <td className="max-w-72 truncate px-2 text-muted-foreground" title={w.definition}>{w.definition || "—"}</td>
                    <td className="px-2"><Chip tone={w.status === "mastered" ? "success" : w.status === "unknown" ? undefined : "brand"}>{STATUS_LABEL[w.status]}</Chip></td>
                    <td className="tnum px-2 text-xs">{rv ? `${Math.round((rv.ok / rv.n) * 100)}% (n=${rv.n})` : "—"}</td>
                    <td className="px-2 text-xs text-muted-foreground whitespace-nowrap">{w.srs.lastReviewedAt ? formatDate(w.srs.due) : "new"}</td>
                    <td className="px-2 text-right whitespace-nowrap">
                      <Button size="icon-xs" variant="ghost" aria-label={`Edit ${w.word}`} onClick={() => setEditing(w)}><Pencil /></Button>
                      <Button size="icon-xs" variant="ghost" aria-label={`Delete ${w.word}`} onClick={() => setDeleting(w)}><Trash2 /></Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader><DialogTitle>Edit word</DialogTitle></DialogHeader>
          {editing && (
            <WordForm
              initial={editing}
              onSave={(p) => {
                const existing = findVocabByWord(getDB()!, p.word);
                if (existing && existing.id !== editing.id) {
                  toast.error(`“${existing.word}” is already in your vocabulary.`);
                  return;
                }
                mutate((d) => ({ ...d, vocab: { ...d.vocab, [editing.id]: { ...d.vocab[editing.id], ...p } } }));
                setEditing(null);
                toast.success("Saved");
              }}
            />
          )}
          <DialogFooter />
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleting?.word}”?</AlertDialogTitle>
            <AlertDialogDescription>The word and its review history will be removed. This cannot be undone (restore from a backup if needed).</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const id = deleting!.id;
                mutate((d) => {
                  const vocab = { ...d.vocab };
                  delete vocab[id];
                  const vocabReviews = Object.fromEntries(Object.entries(d.vocabReviews).filter(([, r]) => r.wordId !== id));
                  return { ...d, vocab, vocabReviews };
                });
                setDeleting(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function VocabInner() {
  const db = useDB()!;
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "review";
  const vc = vocabCounts(db);
  const [formKey, setFormKey] = useState(0);
  return (
    <Page wide>
      <PageHeader
        title="Vocabulary"
        description="Academic vocabulary with spaced repetition. Translations are never shown during timed practice."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/import?tab=vocab"><Upload /> Import</Link>
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Words" value={vc.total} />
        <Stat label="Due" value={vc.due} tone={vc.due ? "warning" : undefined} />
        <Stat label="New" value={vc.new} sub={`goal ${db.settings.dailyNewWords}/day`} />
        <Stat label="Mastered" value={vc.mastered} tone="success" sub="interval ≥ 21 days" />
        <Stat label="Difficult" value={vc.difficult} tone={vc.difficult ? "error" : undefined} />
        <Stat label="Recall rate" value={vc.retention === null ? "—" : `${Math.round(vc.retention * 100)}%`} sub={`n=${vc.reviews} reviews`} />
      </div>
      <Tabs value={tab} onValueChange={(v) => router.replace(`/vocabulary?tab=${v}`)}>
        <TabsList>
          <TabsTrigger value="review"><Star className="size-3.5" /> Review</TabsTrigger>
          <TabsTrigger value="words">Words</TabsTrigger>
          <TabsTrigger value="add">Add word</TabsTrigger>
        </TabsList>
        <TabsContent value="review" className="mt-4"><Review /></TabsContent>
        <TabsContent value="words" className="mt-4"><WordList /></TabsContent>
        <TabsContent value="add" className="mt-4">
          <Panel title="Add a word">
            <WordForm
              key={formKey}
              onSave={(p) => {
                const w = vocabFromItem({ word: p.word, partOfSpeech: p.partOfSpeech, translationRu: p.translationRu, definition: p.definition, example: p.example, synonyms: p.synonyms, antonyms: p.antonyms, confusedWith: p.confusedWith, notes: p.notes });
                if (findVocabByWord(getDB()!, w.word)) {
                  toast.error(`“${w.word}” is already in your vocabulary.`);
                  return;
                }
                mutate((d) => ({ ...d, vocab: { ...d.vocab, [w.id]: w } }));
                toast.success(`Added “${w.word}”`);
                setFormKey((k) => k + 1);
              }}
            />
          </Panel>
        </TabsContent>
      </Tabs>
    </Page>
  );
}

export default function VocabularyPage() {
  return (
    <Suspense>
      <VocabInner />
    </Suspense>
  );
}
