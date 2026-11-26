"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardCopy, FileUp, Sparkles, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Chip, Page, PageHeader, Panel } from "@/components/bits";
import { flush, getDB, mutate, useDB } from "@/lib/store";
import {
  applyPracticeSetImport,
  applyVocabImport,
  previewPracticeSetImport,
  previewVocabImport,
  type ImportPreview,
  type VocabPreview,
} from "@/lib/importer";
import { applyTutorReview, buildGenerationPrompt, PRACTICE_SET_EXAMPLE, TUTOR_REVIEW_EXAMPLE } from "@/lib/tutor";
import { SAMPLE_SET } from "@/lib/sample";
import { copyText } from "@/lib/actions";
import { skillLabel } from "@/lib/taxonomy";
import { VOCAB_SCHEMA_VERSION } from "@/lib/schemas";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { applyExamImport, previewExamImport, type ExamImportPreview } from "@/lib/exam-import";
import { buildDemoExam, DEMO_EXAM_ID } from "@/lib/exam-demo";
import { buildExamGenerationPrompt, buildModuleGenerationPrompt } from "@/lib/exam-prompts";
import { MODULE_SLOTS, slotLabel } from "@/lib/exam";
import { DOMAINS } from "@/lib/taxonomy";
import type { ModuleSlotId } from "@/lib/types";

const VOCAB_EXAMPLE = {
  schemaVersion: VOCAB_SCHEMA_VERSION,
  kind: "ascend.vocabulary",
  words: [
    {
      word: "ubiquitous",
      partOfSpeech: "adjective",
      translationRu: "вездесущий, повсеместный",
      definition: "present, appearing, or found everywhere",
      example: "Smartphones have become ubiquitous in modern classrooms.",
      synonyms: ["pervasive", "omnipresent"],
      antonyms: ["rare", "scarce"],
      confusedWith: ["ambiguous"],
      sourceQuestionId: "claude-rw-014",
    },
  ],
};

function FileButton({ onText }: { onText: (t: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="application/json,.json,.txt"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > 10_000_000) {
            toast.error("File is larger than 10 MB");
            return;
          }
          onText(await f.text());
          e.target.value = "";
        }}
      />
      <Button variant="outline" size="sm" onClick={() => ref.current?.click()}>
        <FileUp /> Upload JSON
      </Button>
    </>
  );
}

function Issues({ errors, warnings }: { errors: string[]; warnings?: string[] }) {
  if (!errors.length && !warnings?.length) return null;
  return (
    <div className="space-y-2">
      {errors.length > 0 && (
        <div className="rounded-md border border-error/30 bg-error/10 p-3 text-xs text-error">
          <div className="mb-1 flex items-center gap-1.5 font-medium">
            <AlertCircle className="size-3.5" /> {errors.length} error(s) — nothing will be imported
          </div>
          <ul className="list-disc space-y-0.5 pl-5 font-mono">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings && warnings.length > 0 && (
        <div className="rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
          <div className="mb-1 flex items-center gap-1.5 font-medium">
            <TriangleAlert className="size-3.5" /> Warnings
          </div>
          <ul className="list-disc space-y-0.5 pl-5">
            {warnings.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="rounded-md border border-border">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
        <span className="text-xs font-medium">{label}</span>
        <Button
          size="xs"
          variant="ghost"
          onClick={async () => {
            const ok = await copyText(text);
            if (ok) toast.success("Copied");
            else toast.error("Clipboard unavailable");
          }}
        >
          <ClipboardCopy /> Copy
        </Button>
      </div>
      <pre className="max-h-72 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">{text}</pre>
    </div>
  );
}

function PracticeSetImport() {
  const db = useDB()!;
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [asCopy, setAsCopy] = useState(false);
  const preview: ImportPreview | null = useMemo(() => (raw.trim() ? previewPracticeSetImport(db, raw, { asCopy }) : null), [db, raw, asCopy]);

  const doImport = async () => {
    try {
      const cur = getDB()!;
      // Re-validate against the latest state to avoid races.
      const fresh = previewPracticeSetImport(cur, raw, { asCopy });
      if (!fresh.ok) throw new Error(fresh.errors[0]);
      if (!mutate((d) => applyPracticeSetImport(d, fresh)) || !(await flush())) return;
      toast.success(`Imported “${fresh.set!.title}” (${fresh.questions.length} questions)`);
      setRaw("");
      router.push("/practice");
    } catch (e) {
      toast.error(`Import failed: ${(e as Error).message}. No data was changed.`);
    }
  };

  const loadDemo = async () => {
    const p = previewPracticeSetImport(getDB()!, JSON.stringify(SAMPLE_SET), { sample: true });
    if (!p.ok) {
      toast.info(p.setExists ? "The demo set is already imported." : p.errors[0]);
      return;
    }
    if (!mutate((d) => applyPracticeSetImport(d, p)) || !(await flush())) return;
    toast.success("Demo set imported. Its attempts are excluded from statistics.");
    router.push("/practice");
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <FileButton onText={setRaw} />
          <Button variant="ghost" size="sm" onClick={() => setRaw(JSON.stringify(PRACTICE_SET_EXAMPLE, null, 2))}>
            Paste example
          </Button>
          <Button variant="ghost" size="sm" onClick={loadDemo}>
            <Sparkles /> Load demo set
          </Button>
        </div>
        <Textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder='Paste practice set JSON here ({"schemaVersion": 1, ...})'
          className="min-h-72 font-mono text-xs"
          spellCheck={false}
        />
        {preview && <Issues errors={preview.errors} warnings={preview.warnings} />}
        {preview?.set && preview.questions.length > 0 && (
          <Panel
            title={
              <span className="flex items-center gap-2">
                {preview.ok ? <CheckCircle2 className="size-4 text-success" /> : <AlertCircle className="size-4 text-error" />}
                Preview — {preview.set.title}
              </span>
            }
            action={
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={asCopy} onChange={(e) => setAsCopy(e.target.checked)} className="accent-[var(--brand)]" />
                  Import as copy
                </label>
                <Button size="sm" disabled={!preview.ok} onClick={doImport}>
                  Import {preview.questions.length} questions
                </Button>
              </div>
            }
          >
            <div className="grid gap-4 text-sm sm:grid-cols-3">
              <div>
                <div className="text-xs text-muted-foreground">Questions</div>
                <div className="tnum text-lg font-semibold">{preview.questions.length}</div>
                <div className="text-xs text-muted-foreground">
                  {preview.set.timeLimitMinutes ? `${preview.set.timeLimitMinutes} min limit` : "No time limit"} · {preview.set.mode}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">Source: {preview.set.sourceName} {preview.set.sourceType !== "official" && <Chip tone="warning">Unofficial</Chip>}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Difficulty</div>
                {(["easy", "medium", "hard"] as const).map((d) => (
                  <div key={d} className="flex justify-between text-xs capitalize">
                    <span>{d}</span>
                    <span className="tnum">{preview.difficulty[d] ?? 0}</span>
                  </div>
                ))}
                <div className="mt-1 text-xs text-muted-foreground">
                  {preview.missingKeyCount ? `${preview.missingKeyCount} without answer key` : "All have answer keys"}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Skills</div>
                {Object.entries(preview.skills).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 text-xs">
                    <span className="truncate">{skillLabel(k)}</span>
                    <span className="tnum">{v}</span>
                  </div>
                ))}
              </div>
            </div>
            {(preview.reusedQuestionIds.length > 0 || preview.contentDuplicates.length > 0) && (
              <div className="mt-3 text-xs text-muted-foreground">
                {preview.reusedQuestionIds.length > 0 && <div>{preview.reusedQuestionIds.length} identical question(s) already stored will be reused (attempt history kept).</div>}
                {preview.contentDuplicates.length > 0 && <div>Possible duplicates: {preview.contentDuplicates.map((d) => `${d.id} ≈ ${d.existingId}`).join(", ")}</div>}
              </div>
            )}
          </Panel>
        )}
      </div>
      <div className="space-y-3">
        <Panel title="Generate questions with an AI assistant">
          <p className="text-xs text-muted-foreground">
            Copy this prompt into Claude (or another assistant), add the topic and count you want, then paste the JSON it returns. Verify questions independently (e.g. with Gemini) before relying on them.
          </p>
          <div className="mt-3 space-y-3">
            <CopyBlock label="Generation prompt" text={buildGenerationPrompt()} />
            <CopyBlock label="Schema example (v1)" text={JSON.stringify(PRACTICE_SET_EXAMPLE, null, 2)} />
          </div>
        </Panel>
      </div>
    </div>
  );
}

function VocabImport() {
  const db = useDB()!;
  const [raw, setRaw] = useState("");
  const preview: VocabPreview | null = useMemo(() => (raw.trim() ? previewVocabImport(db, raw) : null), [db, raw]);
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="space-y-3">
        <div className="flex gap-2">
          <FileButton onText={setRaw} />
          <Button variant="ghost" size="sm" onClick={() => setRaw(JSON.stringify(VOCAB_EXAMPLE, null, 2))}>
            Paste example
          </Button>
        </div>
        <Textarea value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Paste vocabulary JSON" className="min-h-60 font-mono text-xs" spellCheck={false} />
        {preview && <Issues errors={preview.errors} />}
        {preview?.ok && (
          <Panel
            title={`${preview.newWords.length} new word(s)`}
            action={
              <Button
                size="sm"
                disabled={preview.newWords.length === 0}
                onClick={async () => {
                  const fresh = previewVocabImport(getDB()!, raw);
                  if (!fresh.ok) {
                    toast.error(fresh.errors[0]);
                    return;
                  }
                  if (!mutate((d) => applyVocabImport(d, fresh)) || !(await flush())) return;
                  toast.success(`Imported ${fresh.newWords.length} word(s)`);
                  setRaw("");
                }}
              >
                Import words
              </Button>
            }
          >
            <div className="flex flex-wrap gap-1.5">
              {preview.newWords.slice(0, 200).map((w) => (
                <Chip key={w.id}>{w.word}</Chip>
              ))}
            </div>
            {preview.duplicates.length > 0 && (
              <div className="mt-3 text-xs text-muted-foreground">
                Skipping {preview.duplicates.length} duplicate(s): {preview.duplicates.slice(0, 30).join(", ")}
              </div>
            )}
          </Panel>
        )}
      </div>
      <Panel title="Vocabulary format (v1)">
        <p className="mb-3 text-xs text-muted-foreground">Ask your AI assistant to extract difficult words from SAT passages in this format. A bare array of word objects is also accepted. Duplicates are detected case-insensitively.</p>
        <CopyBlock label="Example" text={JSON.stringify(VOCAB_EXAMPLE, null, 2)} />
      </Panel>
    </div>
  );
}

function TutorImport({ sessionId, runId }: { sessionId: string | null; runId: string | null }) {
  const db = useDB()!;
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<{ errors: string[]; changes: string[] } | null>(null);
  const { sessionId: exampleSession, ...exampleRest } = TUTOR_REVIEW_EXAMPLE;
  const example = runId ? { ...exampleRest, examRunId: runId } : { ...exampleRest, sessionId: sessionId ?? exampleSession };
  const submitted = Object.values(db.sessions)
    .filter((s) => s.status === "submitted")
    .sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""))
    .slice(0, 8);
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="space-y-3">
        <div className="flex gap-2">
          <FileButton onText={setRaw} />
        </div>
        <Textarea value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Paste the tutor's ascend.tutorReview JSON" className="min-h-60 font-mono text-xs" spellCheck={false} />
        <Button
          disabled={!raw.trim()}
          onClick={async () => {
            const r = applyTutorReview(getDB()!, raw);
            setResult({ errors: r.errors, changes: [] });
            if (r.ok && r.db) {
              if (!mutate(() => r.db!) || !(await flush())) return;
              setResult({ errors: [], changes: r.changes });
              toast.success(`Applied ${r.changes.length} change(s)`);
            } else toast.error("Review not applied");
          }}
        >
          Apply review
        </Button>
        {result && <Issues errors={result.errors} />}
        {result && result.changes.length > 0 && (
          <Panel title="Applied changes">
            <ul className="list-disc space-y-0.5 pl-5 text-xs">
              {result.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      <div className="space-y-3">
        <Panel title="How it works">
          <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
            <li>On a results page, click <b>Copy for AI Tutor</b> and paste the report into ChatGPT.</li>
            <li>Ask it to verify grading and reply with JSON in the format below.</li>
            <li>Paste the JSON here. Original grades are preserved; corrections are recorded with source “tutor”.</li>
          </ol>
          {submitted.length > 0 && (
            <div className="mt-3 space-y-1">
              <div className="text-[11px] text-muted-foreground">Recent session ids</div>
              {submitted.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-2 text-xs">
                  <Link href={`/results/${s.id}`} className="truncate hover:underline">{s.title}</Link>
                  <code className="font-mono text-[10px] text-muted-foreground">{s.id}</code>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <CopyBlock label="Tutor review format (v1)" text={JSON.stringify(example, null, 2)} />
      </div>
    </div>
  );
}

function ExamImport() {
  const db = useDB()!;
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [slot, setSlot] = useState<ModuleSlotId>("rw1");
  const preview: ExamImportPreview | null = useMemo(() => (raw.trim() ? previewExamImport(db, raw) : null), [db, raw]);
  const draft = Object.values(db.adaptiveExams).find((e) => e.sourceType !== "sample");

  const doImport = async (text: string, sample = false) => {
    try {
      const fresh = previewExamImport(getDB()!, text, { sample });
      if (!fresh.ok) throw new Error(fresh.errors[0]);
      if (!mutate((d) => applyExamImport(d, fresh)) || !(await flush())) return;
      toast.success(fresh.missingSlots.length ? `Saved draft “${fresh.exam!.title}”. ${fresh.missingSlots.length} module(s) still missing.` : `“${fresh.exam!.title}” is ready to start.`);
      setRaw("");
      if (!fresh.missingSlots.length) router.push("/tests");
    } catch (e) {
      toast.error(`Import failed: ${(e as Error).message}. No data was changed.`);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_400px]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <FileButton onText={setRaw} />
          {!db.adaptiveExams[DEMO_EXAM_ID] && (
            <Button variant="ghost" size="sm" onClick={() => void doImport(JSON.stringify(buildDemoExam()), true)}>
              <Sparkles /> Load demo test
            </Button>
          )}
        </div>
        <Textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder='Paste a full test ({"kind": "ascend.adaptiveExam", ...}) or one module ({"kind": "ascend.adaptiveModule", ...})'
          className="min-h-72 font-mono text-xs"
          spellCheck={false}
        />
        {preview && <Issues errors={preview.errors} warnings={preview.warnings} />}
        {preview?.exam && preview.modules.length > 0 && (
          <Panel
            title={
              <span className="flex items-center gap-2">
                {preview.ok ? <CheckCircle2 className="size-4 text-success" /> : <AlertCircle className="size-4 text-error" />}
                Preview — {preview.exam.title}
              </span>
            }
            action={
              <Button size="sm" disabled={!preview.ok} onClick={() => void doImport(raw)}>
                Import {preview.modules.length} module{preview.modules.length > 1 ? "s" : ""}
              </Button>
            }
          >
            <div className="text-xs text-muted-foreground">
              {preview.existing ? "Adds to an existing draft. " : ""}Source: {preview.exam.sourceName} {preview.exam.sourceType !== "official" && <Chip tone="warning">Unofficial</Chip>} ·{" "}
              {preview.questions.length} new question(s){preview.reusedQuestionIds.length ? `, ${preview.reusedQuestionIds.length} reused` : ""}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[520px] text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Module</th>
                    <th className="font-medium">Questions</th>
                    <th className="font-medium">Pretest</th>
                    <th className="font-medium">Easy/Med/Hard</th>
                    <th className="font-medium">SPR</th>
                    <th className="font-medium">Mean b</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {preview.modules.map((m) => (
                    <tr key={m.slot}>
                      <td className="py-1.5">{slotLabel(m.slot)}</td>
                      <td className="tnum">{m.count}</td>
                      <td className="tnum">{m.pretest}</td>
                      <td className="tnum">{m.difficulty.easy}/{m.difficulty.medium}/{m.difficulty.hard}</td>
                      <td className="tnum">{m.slot.startsWith("math") ? m.spr : "—"}</td>
                      <td className="tnum" title={m.labelEstimated ? `${m.labelEstimated} estimated from difficulty labels` : "Author parameters"}>{m.meanB.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.routes.length > 0 && (
              <details className="mt-3 text-xs">
                <summary className="cursor-pointer text-muted-foreground">Scored domain counts per route</summary>
                <table className="mt-2 w-full">
                  <tbody className="divide-y divide-border">
                    {preview.routes.flatMap((r) => r.domains.map((dm) => (
                      <tr key={`${r.section}:${r.branch}:${dm.domainId}`}>
                        <td className="py-1">Module 1 + {r.branch}</td>
                        <td>{DOMAINS.find((x) => x.id === dm.domainId)?.name}</td>
                        <td className={`tnum text-right ${dm.n < dm.min || dm.n > dm.max ? "text-warning" : ""}`}>
                          {dm.n} <span className="text-muted-foreground">({dm.min}–{dm.max})</span>
                        </td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </details>
            )}
            <div className="mt-3 text-xs">
              {preview.missingSlots.length ? (
                <span className="text-warning">After import, still missing: {preview.missingSlots.map(slotLabel).join(", ")}. The test cannot be started until every module is valid.</span>
              ) : (
                <span className="text-success">Complete — ready to start after import.</span>
              )}
            </div>
          </Panel>
        )}
      </div>
      <div className="space-y-3">
        <Panel title="Generate an adaptive test with an AI assistant">
          <p className="text-xs text-muted-foreground">
            A full test has 6 modules and 147 questions (98 are administered per attempt). Generating one module per reply is more reliable: every module file repeats the same exam header, and Ascend keeps a draft until all modules are present.
          </p>
          <div className="mt-3 space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Module</span>
              <Select value={slot} onValueChange={(v) => setSlot(v as ModuleSlotId)}>
                <SelectTrigger className="h-8 flex-1"><SelectValue /></SelectTrigger>
                <SelectContent>{MODULE_SLOTS.map((x) => <SelectItem key={x} value={x}>{slotLabel(x)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <CopyBlock
              label="Per-module prompt"
              text={buildModuleGenerationPrompt(slot, draft ? { id: draft.id, title: draft.title, sections: draft.sections, source: { type: draft.sourceType, name: draft.sourceName } } : undefined)}
            />
            <CopyBlock label="Full-test prompt" text={buildExamGenerationPrompt()} />
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Never paste protected or leaked test material. Generated questions are labelled unofficial; verify answer keys before relying on estimates.
          </p>
        </Panel>
      </div>
    </div>
  );
}

function ImportInner() {
  const params = useSearchParams();
  const tab = params.get("tab") ?? "sets";
  return (
    <Page wide>
      <PageHeader title="Import" description="Bring in AI-generated practice sets, adaptive practice tests, vocabulary, and tutor reviews. Invalid imports never change existing data." />
      <Tabs defaultValue={tab}>
        <TabsList>
          <TabsTrigger value="sets">Practice sets</TabsTrigger>
          <TabsTrigger value="exam">Adaptive tests</TabsTrigger>
          <TabsTrigger value="vocab">Vocabulary</TabsTrigger>
          <TabsTrigger value="tutor">Tutor review</TabsTrigger>
        </TabsList>
        <TabsContent value="sets" className="mt-4">
          <PracticeSetImport />
        </TabsContent>
        <TabsContent value="exam" className="mt-4">
          <ExamImport />
        </TabsContent>
        <TabsContent value="vocab" className="mt-4">
          <VocabImport />
        </TabsContent>
        <TabsContent value="tutor" className="mt-4">
          <TutorImport sessionId={params.get("session")} runId={params.get("run")} />
        </TabsContent>
      </Tabs>
      <p className="mt-6 text-xs text-muted-foreground">
        Full backups are in <Link href="/settings" className="underline">Settings</Link>.
      </p>
    </Page>
  );
}

export default function ImportPage() {
  return (
    <Suspense>
      <ImportInner />
    </Suspense>
  );
}
