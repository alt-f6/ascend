"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ClipboardCopy, Download, FileWarning, RotateCcw, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Acc, Chip, Empty, Page, PageHeader, Panel, Stat } from "@/components/bits";
import { QuestionReview } from "@/components/question-review";
import { mutate, useDB } from "@/lib/store";
import { attemptCorrectness, examElapsedMs, sessionAttempts } from "@/lib/session";
import { attemptOutcomes } from "@/lib/analytics";
import { buildTutorReport } from "@/lib/tutor";
import { copyText, downloadText, startCustomSession, startSetSession } from "@/lib/actions";
import { formatDate, formatDuration } from "@/lib/ids";
import { skillLabel } from "@/lib/taxonomy";
import { findVocabByWord, vocabFromItem } from "@/lib/importer";
import type { Difficulty } from "@/lib/types";

export default function ResultsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB()!;
  const s = db.sessions[id];
  const [filter, setFilter] = useState<"all" | "wrong" | "guessed">("all");

  const data = useMemo(() => {
    if (!s) return null;
    const atts = sessionAttempts(db, s.id);
    const valid = atts.filter((a) => db.questions[a.questionId] && !db.questions[a.questionId].invalidated);
    const graded = valid.filter((a) => attemptCorrectness(a) !== null);
    const counts = attemptOutcomes(db, atts);
    const byDiff: Record<Difficulty, { n: number; c: number }> = { easy: { n: 0, c: 0 }, medium: { n: 0, c: 0 }, hard: { n: 0, c: 0 } };
    const bySkill: Record<string, { n: number; c: number }> = {};
    const conf = { confident: { n: 0, c: 0 }, unsure: { n: 0, c: 0 }, guessed: { n: 0, c: 0 }, none: { n: 0, c: 0 } };
    for (const a of graded) {
      const q = db.questions[a.questionId];
      if (!q) continue;
      byDiff[q.difficulty].n++;
      if (attemptCorrectness(a)) byDiff[q.difficulty].c++;
      const k = q.skillId;
      bySkill[k] ??= { n: 0, c: 0 };
      bySkill[k].n++;
      if (attemptCorrectness(a)) bySkill[k].c++;
      const ck = a.confidence ?? "none";
      conf[ck].n++;
      if (attemptCorrectness(a)) conf[ck].c++;
    }
    const guessedCorrect = graded.filter((a) => attemptCorrectness(a) && a.confidence === "guessed");
    const flagged = Array.from(new Set(s.questionIds.flatMap((q) => s.responses[q]?.flaggedWords ?? [])));
    return { valid, ...counts, byDiff, bySkill, conf, guessedCorrect, flagged };
  }, [db, s]);

  if (!s || !data) {
    return (
      <Page>
        <Empty title="Session not found" description="It may have been deleted or restored from a different backup." action={<Button asChild variant="outline"><Link href="/practice">Practice Library</Link></Button>} />
      </Page>
    );
  }
  if (s.status !== "submitted") {
    return (
      <Page>
        <Empty title="This session is still in progress" action={<Button asChild><Link href={`/practice/${s.id}`}>Resume session</Link></Button>} />
      </Page>
    );
  }

  const questionIds = [...new Set(s.questionIds)];
  const n = questionIds.length;
  const accuracy = data.graded ? Math.round((data.correct / data.graded) * 100) : null;
  const wrongIds = data.valid.filter((a) => attemptCorrectness(a) === false).map((a) => a.questionId);
  const guessedIds = new Set(data.valid.filter((a) => a.confidence === "guessed").map((a) => a.questionId));
  const examElapsed = examElapsedMs(s);

  const copyReport = async () => {
    const text = buildTutorReport(db, s.id);
    if (await copyText(text)) toast.success("Report copied. Paste it into your AI tutor.");
    else {
      downloadText(`ascend-report-${s.id}.md`, text, "text/markdown");
      toast.info("Clipboard unavailable — report downloaded instead.");
    }
  };

  const addFlagged = () => {
    let added = 0;
    mutate((d) => {
      const vocab = { ...d.vocab };
      for (const w of data.flagged) {
        if (findVocabByWord({ ...d, vocab }, w)) continue;
        const qid = s.questionIds.find((q) => s.responses[q]?.flaggedWords.includes(w)) ?? undefined;
        const known = qid ? d.questions[qid]?.vocabulary?.find((v) => v.word.toLowerCase() === w.toLowerCase()) : undefined;
        const nw = vocabFromItem({ word: w, sourceQuestionId: qid, translationRu: known?.translationRu, definition: known?.definition, partOfSpeech: known?.partOfSpeech, example: known?.example });
        vocab[nw.id] = nw;
        added++;
      }
      return { ...d, vocab };
    });
    toast.success(added ? `Added ${added} word(s) to vocabulary` : "All flagged words are already in your vocabulary");
  };

  const list = questionIds
    .map((qid, i) => ({ qid, i, a: db.attempts[`${s.id}:${qid}`] }))
    .filter(({ qid }) => filter === "all" || (filter === "wrong" ? wrongIds.includes(qid) : guessedIds.has(qid)));

  return (
    <Page>
      <PageHeader
        title={s.title}
        description={
          <>
            Submitted {formatDate(s.submittedAt!)} · {s.mode}
            {s.autoSubmitted && " · auto-submitted at time limit"}
            {s.timeLimitMs ? ` · limit ${formatDuration(s.timeLimitMs)}` : " · untimed"}
          </>
        }
        actions={
          <>
            <Button onClick={copyReport} className="bg-brand text-white hover:bg-brand-hover">
              <ClipboardCopy /> Copy for AI Tutor
            </Button>
            <Button variant="outline" onClick={() => downloadText(`ascend-report-${s.id}.md`, buildTutorReport(db, s.id), "text/markdown")} aria-label="Download report">
              <Download />
            </Button>
            <Button variant="outline" asChild>
              <Link href={`/import?tab=tutor&session=${s.id}`}>
                <Upload /> Import tutor review
              </Link>
            </Button>
          </>
        }
      />

      {s.examRunId && (
        <Panel className="mb-4">
          <p className="text-sm text-muted-foreground">
            This is one module of an adaptive practice test. Estimated scores, the route and unscored questions are on the{" "}
            <Link href={`/tests/results/${s.examRunId}`} className="text-foreground underline">full test results</Link>.
          </p>
        </Panel>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
        <Stat label="Accuracy" value={accuracy === null ? "—" : `${accuracy}%`} sub={`${data.correct}/${data.graded} graded`} tone="brand" />
        <Stat label="Correct" value={data.correct} tone="success" />
        <Stat label="Incorrect" value={data.incorrect} tone={data.incorrect ? "error" : undefined} />
        <Stat label="Skipped" value={data.skipped} />
        <Stat label="Ungraded" value={data.ungraded} sub={data.ungraded ? "needs external grading" : undefined} tone={data.ungraded ? "warning" : undefined} />
        <Stat label="Invalidated" value={data.invalidated} />
        <Stat label="Active study time" value={formatDuration(s.elapsedMs)} sub={examElapsed === null ? undefined : `${formatDuration(examElapsed)} exam elapsed`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title="By difficulty">
          <table className="w-full text-sm">
            <tbody>
              {(["easy", "medium", "hard"] as const).map((d) => (
                <tr key={d} className="border-b border-border last:border-0">
                  <td className="py-1.5 capitalize">{d}</td>
                  <td className="py-1.5 text-right"><Acc correct={data.byDiff[d].c} n={data.byDiff[d].n} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="By skill">
          <table className="w-full text-sm">
            <tbody>
              {Object.entries(data.bySkill).map(([k, v]) => (
                <tr key={k} className="border-b border-border last:border-0">
                  <td className="py-1.5 pr-2">{skillLabel(k)}</td>
                  <td className="py-1.5 text-right whitespace-nowrap"><Acc correct={v.c} n={v.n} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {Object.keys(data.bySkill).length === 0 && <div className="text-xs text-muted-foreground">No graded questions.</div>}
        </Panel>
        <Panel title="Confidence">
          <table className="w-full text-sm">
            <tbody>
              {(["confident", "unsure", "guessed", "none"] as const).map((c) => (
                <tr key={c} className="border-b border-border last:border-0">
                  <td className="py-1.5 capitalize">{c === "none" ? "Not rated" : c}</td>
                  <td className="py-1.5 text-right"><Acc correct={data.conf[c].c} n={data.conf[c].n} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.guessedCorrect.length > 0 && (
            <div className="mt-3 rounded-md border border-warning/30 bg-warning/10 p-2 text-xs text-warning">
              {data.guessedCorrect.length} correct answer(s) were guesses. They earn no mastery credit — consider adding them to the Mistake Journal.
            </div>
          )}
        </Panel>
      </div>

      {data.flagged.length > 0 && (
        <Panel className="mt-4" title="Flagged vocabulary" action={<Button size="sm" variant="outline" onClick={addFlagged}>Add all to vocabulary</Button>}>
          <div className="flex flex-wrap gap-1.5">
            {data.flagged.map((w) => (
              <Chip key={w} tone={findVocabByWord(db, w) ? "success" : undefined}>{w}</Chip>
            ))}
          </div>
        </Panel>
      )}

      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-md border border-border p-0.5 text-xs">
          {(["all", "wrong", "guessed"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded px-2 py-1 ${filter === f ? "bg-muted text-foreground" : "text-muted-foreground"}`}>
              {f === "all" ? `All (${n})` : f === "wrong" ? `Incorrect & skipped (${wrongIds.length})` : `Guessed (${guessedIds.size})`}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          {wrongIds.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const sid = startCustomSession({ title: `Retry mistakes — ${s.title}`, questionIds: wrongIds, mode: "learning", kind: "mistakes", timeLimitMinutes: null });
                if (sid) router.push(`/practice/${sid}`);
              }}
            >
              <FileWarning /> Retry incorrect
            </Button>
          )}
          {s.setId && db.sets[s.setId] && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const sid = startSetSession(s.setId!, s.timeLimitMs !== null);
                if (sid) router.push(`/practice/${sid}`);
              }}
            >
              <RotateCcw /> Retake set
            </Button>
          )}
        </div>
      </div>
      <div className="space-y-2">
        {list.map(({ qid, i, a }) => {
          const q = db.questions[qid];
          if (!q) return null;
          return <QuestionReview key={qid} db={db} q={q} a={a} r={s.responses[qid]} index={i} defaultOpen={filter !== "all" || n <= 3} />;
        })}
        {list.length === 0 && <Empty title="Nothing to show for this filter" />}
      </div>
    </Page>
  );
}
