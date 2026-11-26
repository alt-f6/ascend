"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, ClipboardCopy, Download, FileWarning, Info, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Acc, Chip, Empty, Page, PageHeader, Panel, ProgressBar, Stat } from "@/components/bits";
import { QuestionReview } from "@/components/question-review";
import { useDB } from "@/lib/store";
import { scoreRun, runDiagnostics, buildExamRunReport, formatModuleTime, type Tally } from "@/lib/exam-report";
import { SCOPE_LABELS, sectionsFor, stageLabel } from "@/lib/exam";
import { SCORE_LABEL, SCORING_CONFIGS } from "@/lib/scoring";
import { attemptCorrectness } from "@/lib/session";
import { copyText, downloadText, startCustomSession } from "@/lib/actions";
import { formatDate, formatDuration } from "@/lib/ids";
import { DOMAINS, SECTION_NAMES, skillLabel } from "@/lib/taxonomy";
import type { SectionScore } from "@/lib/scoring";

function ScoreCard({ s, title }: { s: SectionScore; title: string }) {
  if (s.status === "insufficient") {
    return (
      <div className="rounded-lg border border-border bg-card px-4 py-3">
        <div className="text-xs text-muted-foreground">{title}</div>
        <div className="mt-1 text-xl font-semibold tracking-tight text-muted-foreground">No estimate</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{s.reason}</div>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{title}</div>
      <div className="tnum mt-1 text-3xl font-semibold tracking-tight">{s.scaled}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">
        Range <span className="tnum">{s.range[0]}–{s.range[1]}</span> · {s.operationalCorrect}/{s.operationalTotal} scored correct
      </div>
    </div>
  );
}

const pct = (t: Tally) => (t.n ? t.correct / t.n : 0);

export default function ExamResults() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB()!;
  const run = db.examRuns[id];
  const [filter, setFilter] = useState<"all" | "wrong" | "unscored">("all");

  if (!run) {
    return <Page><Empty title="Practice test not found" action={<Button asChild variant="outline"><Link href="/tests">Practice Tests</Link></Button>} /></Page>;
  }
  if (run.status !== "completed") {
    return <Page><Empty title="This practice test is still in progress" action={<Button asChild><Link href={`/tests/run/${run.id}`}>Return to test</Link></Button>} /></Page>;
  }

  const exam = db.adaptiveExams[run.examId];
  const score = scoreRun(db, run);
  const original = scoreRun(db, run, { original: true });
  const changed = score && original && JSON.stringify(score) !== JSON.stringify(original);
  const d = runDiagnostics(db, run);
  const sample = exam?.sourceType === "sample";
  const config = SCORING_CONFIGS[run.scoringVersion];
  const estimated = score ? Object.values(score.sections).reduce((n, s) => n + (s!.status === "estimated" ? s!.estimatedParamCount : 0), 0) : 0;
  const pretestCount = d.rows.filter((r) => r.pretest).length;
  const wrongIds = d.rows.filter((r) => !r.q.invalidated && r.a && attemptCorrectness(r.a) === false).map((r) => r.q.id);

  const copyReport = async () => {
    const text = buildExamRunReport(db, run.id);
    if (await copyText(text)) toast.success("Report copied. Paste it into your AI tutor.");
    else {
      downloadText(`ascend-test-report-${run.id}.md`, text, "text/markdown");
      toast.info("Clipboard unavailable — report downloaded instead.");
    }
  };

  const rows = d.rows.filter((r) => filter === "all" || (filter === "unscored" ? r.pretest : wrongIds.includes(r.q.id)));

  return (
    <Page>
      <PageHeader
        title={run.title}
        description={
          <>
            {SCOPE_LABELS[run.scope]} · {run.mode === "strict" ? "strict timing" : "untimed practice mode"} · completed {formatDate(run.completedAt!)}
            {sample && " · demo (excluded from statistics)"}
          </>
        }
        actions={
          <>
            <Button onClick={copyReport} className="bg-brand text-white hover:bg-brand-hover"><ClipboardCopy /> Copy for AI Tutor</Button>
            <Button variant="outline" aria-label="Download report" onClick={() => downloadText(`ascend-test-report-${run.id}.md`, buildExamRunReport(db, run.id), "text/markdown")}><Download /></Button>
            <Button variant="outline" asChild><Link href={`/import?tab=tutor&run=${run.id}`}><Upload /> Import tutor review</Link></Button>
          </>
        }
      />

      {run.abandonedAt ? (
        <Panel className="mb-4"><p className="text-sm text-muted-foreground">This test was ended early, so no score is estimated. Every submitted answer is kept and counts toward your skill statistics.</p></Panel>
      ) : score ? (
        <section className="mb-4 rounded-lg border border-brand/30 bg-brand/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{SCORE_LABEL}</h2>
            <Chip tone="warning">Not an official or validated SAT score</Chip>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {score.total && (
              <div className="rounded-lg border border-border bg-card px-4 py-3">
                <div className="text-xs text-muted-foreground">Estimated total</div>
                <div className="tnum mt-1 text-3xl font-semibold tracking-tight text-brand">{score.total.scaled}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">Range <span className="tnum">{score.total.range[0]}–{score.total.range[1]}</span></div>
              </div>
            )}
            {sectionsFor(run.scope).map((s) => score.sections[s] && <ScoreCard key={s} s={score.sections[s]!} title={`${SECTION_NAMES[s]} (estimate)`} />)}
          </div>
          {changed && original && (
            <p className="mt-3 text-xs text-muted-foreground">
              Recalculated after answer-key corrections, regrades or invalidations. Estimate at completion:{" "}
              {original.total ? `${original.total.scaled} total` : Object.values(original.sections).map((s) => `${SECTION_NAMES[s!.section]} ${s!.status === "estimated" ? s!.scaled : "no estimate"}`).join(", ")}.
            </p>
          )}
          <details className="mt-3 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none"><Info className="mr-1 inline size-3.5" />How this estimate is calculated</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Ability is the maximum-likelihood estimate (pattern scoring, as described in the Digital SAT technical manual) from every scored question in both modules, under a 3PL model. The {pretestCount} unscored pretest questions and any invalidated questions are excluded; a section needs enough usable scored questions to be estimated. Wrong answers and omissions score the same: there is no guessing penalty.</li>
              <li>{estimated > 0 ? `${estimated} of the scored items use parameters estimated from their difficulty label` : "Item parameters come from the package"}, not College Board calibration. College Board&apos;s θ-to-score tables are unpublished; this simulation maps θ linearly onto each section&apos;s published score distribution (Class of 2025: R&W mean {config?.scale.rw.mean}, SD {config?.scale.rw.sd}; Math mean {config?.scale.math.mean}, SD {config?.scale.math.sd}), rounded to 10. All correct converts to 800 and none correct to 200.</li>
              <li>The range is ±1 conditional standard error (1/√information at your estimate) under the same model. It ignores uncertainty in the item parameters and is not a validated confidence interval.</li>
              <li>Model version {run.scoringVersion}; routing {run.routingVersion}. Results are reproducible from your stored answers.</li>
            </ul>
          </details>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Raw accuracy (scored)" value={d.scored.n ? `${Math.round(pct(d.scored) * 100)}%` : "—"} sub={`${d.scored.correct}/${d.scored.n} scored questions`} tone="brand" />
        <Stat label="Unscored pretest" value={d.pretest.n} sub={`${d.pretest.correct} correct · not in the estimate`} />
        <Stat label="Invalidated" value={d.invalidated} sub={d.invalidated ? "excluded from scoring" : undefined} />
        <Stat label="Administered" value={d.rows.length} sub={`${d.modules.length} modules`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Adaptive route (revealed after completion)">
          <div className="space-y-3 text-sm">
            {sectionsFor(run.scope).map((s) => {
              const r = run.routing[s];
              return (
                <div key={s}>
                  <div className="font-medium">{SECTION_NAMES[s]}</div>
                  {r ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Chip>Module 1 · {r.operationalCorrect}/{r.operationalTotal} scored correct</Chip>
                      <ArrowRight className="size-3.5" />
                      <Chip tone={r.branch === "higher" ? "brand" : undefined}>Module 2 · {r.branch} difficulty</Chip>
                      <span className="w-full">
                        {r.fallback ? "Fallback route: module 1 had no usable scored questions, so no ability-based decision was possible." : <>Provisional θ {r.theta.toFixed(2)} (EAP) {r.method === "theta-cut" ? `vs routing point ${r.thetaCut?.toFixed(2)}` : `· information ${r.information?.lower.toFixed(1)} lower / ${r.information?.higher.toFixed(1)} higher`}</>}
                        {r.estimatedParamCount > 0 && " · estimated parameters"}
                      </span>
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">Not routed (module 1 not completed).</div>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
        <Panel title="Modules and time" bodyClassName="p-0">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border">
              {d.modules.map((m) => (
                <tr key={m.stage}>
                  <td className="px-4 py-2">
                    <div>{stageLabel(m.stage)}</div>
                    <div className="text-[11px] text-muted-foreground">{m.branch === "standard" ? "routing module" : `${m.branch} difficulty`}{m.autoSubmitted ? " · auto-submitted" : ""}</div>
                  </td>
                  <td className="px-2 py-2 text-right"><Acc correct={m.scored.correct} n={m.scored.n} /></td>
                  <td className="px-2 py-2 text-right text-xs text-muted-foreground">{m.answered}/{m.total} answered</td>
                  <td className="px-4 py-2 text-right text-xs text-muted-foreground whitespace-nowrap">{run.mode === "strict" ? formatModuleTime(m) : formatDuration(m.activeMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {run.irregularities.length > 0 && (
            <ul className="border-t border-border px-4 py-2 text-xs text-warning">
              {run.irregularities.map((x, i) => <li key={i}>{x.detail}</li>)}
            </ul>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title="By content domain (scored)" className="lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-2">
            {sectionsFor(run.scope).map((section) => (
              <div key={section} className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">{SECTION_NAMES[section]}</div>
                {DOMAINS.filter((dm) => dm.section === section).map((dm) => {
                  const t = d.byDomain[dm.id] ?? { n: 0, correct: 0 };
                  return (
                    <div key={dm.id}>
                      <div className="flex justify-between gap-2 text-xs"><span>{dm.name}</span><Acc correct={t.correct} n={t.n} /></div>
                      <ProgressBar value={pct(t)} className="mt-1" tone={t.n && pct(t) < 0.6 ? "warning" : "brand"} />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="By difficulty (scored)">
          <table className="w-full text-sm">
            <tbody>
              {(["easy", "medium", "hard"] as const).map((k) => (
                <tr key={k} className="border-b border-border last:border-0">
                  <td className="py-1.5 capitalize">{k}</td>
                  <td className="py-1.5 text-right"><Acc correct={d.byDifficulty[k].correct} n={d.byDifficulty[k].n} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-muted-foreground">Difficulty labels come from the test author.</p>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Strengths and weaknesses">
          {d.weakSkills.length ? (
            <ul className="space-y-2 text-sm">
              {d.weakSkills.map(({ skillId, tally }) => (
                <li key={skillId} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate">{skillLabel(skillId)}</span>
                  <span className="flex items-center gap-2">
                    <Acc correct={tally.correct} n={tally.n} />
                    <Button size="xs" variant="outline" asChild><Link href={`/practice?skill=${encodeURIComponent(skillId)}`}>Practice</Link></Button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No skill below 75% with at least two scored questions.</p>
          )}
          {Object.entries(d.bySkill).filter(([, t]) => t.n >= 2 && pct(t) === 1).length > 0 && (
            <div className="mt-3 text-xs text-muted-foreground">
              Perfect: {Object.entries(d.bySkill).filter(([, t]) => t.n >= 2 && pct(t) === 1).map(([k]) => skillLabel(k)).join(", ")}
            </div>
          )}
          <p className="mt-3 text-[11px] text-muted-foreground">Per-skill samples in one test are small. Your Skill Tree combines this test with all other practice.</p>
        </Panel>
        <Panel title="Time analysis">
          <div className="space-y-1.5 text-sm">
            {d.modules.map((m) => (
              <div key={m.stage} className="flex justify-between gap-2 text-xs">
                <span>{stageLabel(m.stage)}</span>
                <span className="tnum text-muted-foreground">{formatDuration(m.activeMs / Math.max(1, m.total))} avg active per question</span>
              </div>
            ))}
          </div>
          <div className="mt-3 text-xs text-muted-foreground">Longest questions</div>
          <ul className="mt-1 space-y-1 text-xs">
            {d.slowest.map((row) => (
              <li key={row.q.id} className="flex justify-between gap-2">
                <span className="truncate">{stageLabel(row.stage)} · Q{row.number} · {skillLabel(row.q.skillId)}</span>
                <span className="tnum">{formatDuration(row.a?.timeMs ?? 0)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-md border border-border p-0.5 text-xs">
          {(["all", "wrong", "unscored"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded px-2 py-1 ${filter === f ? "bg-muted text-foreground" : "text-muted-foreground"}`}>
              {f === "all" ? `All (${d.rows.length})` : f === "wrong" ? `Incorrect & skipped (${wrongIds.length})` : `Unscored (${d.pretest.n})`}
            </button>
          ))}
        </div>
        {wrongIds.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const sid = startCustomSession({ title: `Retry mistakes — ${run.title}`, questionIds: wrongIds, mode: "learning", kind: "mistakes", timeLimitMinutes: null });
              if (sid) router.push(`/practice/${sid}`);
            }}
          >
            <FileWarning /> Retry incorrect
          </Button>
        )}
      </div>
      <div className="space-y-2">
        {rows.map((row, i) => {
          const header = i === 0 || rows[i - 1].stage !== row.stage;
          return (
            <div key={`${row.stage}:${row.q.id}`}>
              {header && <h3 className="mt-4 mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">{stageLabel(row.stage)}</h3>}
              <QuestionReview db={db} q={row.q} a={row.a} r={row.r} index={row.number - 1} badge={row.pretest ? <Chip title="Unscored pretest question">Unscored</Chip> : undefined} />
            </div>
          );
        })}
        {rows.length === 0 && <Empty title="Nothing to show for this filter" />}
      </div>
      <p className="mt-6 text-xs text-muted-foreground">
        Mistakes from scored and unscored questions are in your <Link href="/mistakes" className="underline">Mistake Journal</Link>. Simulated results are listed separately from official scores in <Link href="/exams" className="underline">Exam History</Link>.
      </p>
    </Page>
  );
}
