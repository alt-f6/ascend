"use client";

import Link from "next/link";
import { ArrowRight, BookOpen, CheckCircle2, Circle, FileWarning, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, Empty, MasteryBadge, Page, PageHeader, Panel, ProgressBar, Stat } from "@/components/bits";
import { mutate, useDB } from "@/lib/store";
import { daysUntil, formatDate, formatDuration, localDate } from "@/lib/ids";
import { mistakeCounts, todayStats, totals, vocabCounts } from "@/lib/analytics";
import { weakestSkills } from "@/lib/mastery";
import { recommendations } from "@/lib/planner";
import { sessionAttempts } from "@/lib/session";
import { skillLabel } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

export default function Dashboard() {
  const db = useDB()!;
  const st = db.settings;
  const days = daysUntil(st.examDate);
  const today = todayStats(db);
  const tot = totals(db);
  const mc = mistakeCounts(db);
  const vc = vocabCounts(db);
  const weak = weakestSkills(db, 5);
  const recs = recommendations(db);
  const todayStr = localDate();
  const tasks = Object.values(db.tasks)
    .filter((t) => t.date === todayStr)
    .sort((a, b) => (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0));
  const tasksDone = tasks.filter((t) => t.status === "done").length;
  const recent = Object.values(db.sessions)
    .filter((s) => s.status === "submitted")
    .sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""))
    .slice(0, 6);
  const studyMin = today.timeMs / 60000;
  const next = recs[0];

  return (
    <Page wide>
      <PageHeader
        title="Dashboard"
        description={
          <>
            {days > 0 ? (
              <>
                <span className="tnum text-foreground">{days}</span> days until the SAT on {formatDate(st.examDate)}.
              </>
            ) : days === 0 ? (
              "Exam day. Every point matters."
            ) : (
              "Exam date has passed — update it in Settings."
            )}
          </>
        }
        actions={
          <Button asChild size="sm" className="bg-brand text-white hover:bg-brand-hover">
            <Link href="/practice">Start practice</Link>
          </Button>
        }
      />

      {/* Scores: official vs target */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Stat label="Days remaining" value={Math.max(0, days)} sub={formatDate(st.examDate)} tone="brand" />
        <Stat label="Official SAT" value={st.officialScores.total} sub={`Math ${st.officialScores.math} · R&W ${st.officialScores.rw}`} hint="Official College Board score" />
        <Stat
          label="Target"
          value={st.targets.total}
          sub={`+${Math.max(0, st.targets.total - st.officialScores.total)} needed · M ${st.targets.math} · R&W ${st.targets.rw}`}
        />
        <Stat label="Questions today" value={today.questions} sub={`goal ${st.dailyQuestionGoal}`} />
        <Stat label="Active study today" value={formatDuration(today.timeMs)} sub={`goal ${st.dailyStudyMinutes} min`} />
        <Stat
          label="Practice accuracy"
          value={tot.graded ? `${Math.round((tot.correct / tot.graded) * 100)}%` : "—"}
          sub={tot.graded ? `n=${tot.graded} graded · ${tot.total} total` : "no graded attempts yet"}
          hint="Unofficial question accuracy. Not an SAT score estimate."
        />
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Official scores come from College Board results. Practice accuracy is the share of correct answers on imported (mostly AI-generated) questions and is not converted to an SAT score.
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* Next activity + queue */}
        <Panel title="Recommended next" className="lg:col-span-2">
          {next ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 rounded-md border border-brand/30 bg-brand/5 p-4 sm:flex-row sm:items-center">
                <Target className="size-5 shrink-0 text-brand" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{next.title}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{next.reason}</div>
                </div>
                <Button asChild size="sm">
                  <Link href={next.href}>
                    Start <ArrowRight />
                  </Link>
                </Button>
              </div>
              {recs.length > 1 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Learning queue</div>
                  <ul className="divide-y divide-border">
                    {recs.slice(1, 6).map((r, i) => (
                      <li key={i} className="flex items-center gap-3 py-2">
                        <span className="tnum w-4 text-xs text-muted-foreground">{i + 2}</span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm">{r.title}</div>
                          <div className="truncate text-xs text-muted-foreground">{r.reason}</div>
                        </div>
                        <span className="text-xs text-muted-foreground tnum">{r.durationMin}m</span>
                        <Link href={r.href} className="text-xs text-brand hover:underline">
                          Open
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">You are all caught up.</div>
          )}
        </Panel>

        {/* Today */}
        <Panel title="Today's progress" action={<Link href="/planner" className="text-xs text-muted-foreground hover:text-foreground">Plan</Link>}>
          <div className="space-y-3">
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-muted-foreground">Questions</span>
                <span className="tnum">{today.questions}/{st.dailyQuestionGoal}</span>
              </div>
              <ProgressBar value={today.questions / Math.max(1, st.dailyQuestionGoal)} />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-muted-foreground">Study time</span>
                <span className="tnum">{Math.round(studyMin)}/{st.dailyStudyMinutes} min</span>
              </div>
              <ProgressBar value={studyMin / Math.max(1, st.dailyStudyMinutes)} tone="success" />
            </div>
            {tasks.length > 0 ? (
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-muted-foreground">Plan tasks</span>
                  <span className="tnum">{tasksDone}/{tasks.length}</span>
                </div>
                <ul className="space-y-1">
                  {tasks.slice(0, 5).map((t) => (
                    <li key={t.id} className="flex items-center gap-2 text-sm">
                      <button
                        aria-label={t.status === "done" ? "Mark not done" : "Mark done"}
                        onClick={() => mutate((d) => ({ ...d, tasks: { ...d.tasks, [t.id]: { ...t, status: t.status === "done" ? "todo" : "done" } } }))}
                      >
                        {t.status === "done" ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-muted-foreground" />}
                      </button>
                      <span className={cn("truncate", t.status === "done" && "text-muted-foreground line-through")}>{t.title}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
                No plan for today. <Link href="/planner" className="text-brand hover:underline">Generate one</Link>.
              </div>
            )}
          </div>
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Panel title="Weakest skills" action={<Link href="/skills" className="text-xs text-muted-foreground hover:text-foreground">Skill tree</Link>}>
          {weak.length ? (
            <ul className="space-y-2">
              {weak.map((w) => (
                <li key={w.skillId} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{skillLabel(w.skillId)}</div>
                    <div className="tnum text-[11px] text-muted-foreground">
                      {Math.round((w.stats.weightedAccuracy ?? 0) * 100)}% weighted · n={w.stats.attempts}
                    </div>
                  </div>
                  <MasteryBadge state={w.stats.state} />
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-2 text-xs text-muted-foreground">
              <p>Not enough verified practice data yet to rank skills.</p>
              <p>Self-reported focus areas:</p>
              <div className="flex flex-wrap gap-1">
                {["Algebra", "Number of Solutions", "Linear Functions", "Craft and Structure", "Academic vocabulary"].map((x) => (
                  <Chip key={x}>{x}</Chip>
                ))}
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Review queue">
          <div className="grid grid-cols-2 gap-3">
            <Link href="/mistakes" className="rounded-md border border-border p-3 hover:bg-muted/40">
              <FileWarning className="size-4 text-error" />
              <div className="tnum mt-2 text-xl font-semibold">{mc.due}</div>
              <div className="text-xs text-muted-foreground">mistakes due · {mc.open} open</div>
            </Link>
            <Link href="/vocabulary?tab=review" className="rounded-md border border-border p-3 hover:bg-muted/40">
              <BookOpen className="size-4 text-brand" />
              <div className="tnum mt-2 text-xl font-semibold">{vc.due}</div>
              <div className="text-xs text-muted-foreground">words due · {vc.new} new</div>
            </Link>
          </div>
          <div className="mt-3 text-xs text-muted-foreground">
            <span className="tnum">{tot.total}</span> questions completed all-time · <span className="tnum">{vc.mastered}</span> words mastered
          </div>
        </Panel>

        <Panel title="Recent sessions" bodyClassName="p-0">
          {recent.length ? (
            <ul className="divide-y divide-border">
              {recent.map((s) => {
                const atts = sessionAttempts(db, s.id).filter((a) => a.correct !== null && !db.questions[a.questionId]?.invalidated);
                const c = atts.filter((a) => a.correct).length;
                return (
                  <li key={s.id}>
                    <Link href={`/results/${s.id}`} className="flex items-center gap-2 px-4 py-2 hover:bg-muted/40">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">{s.title}</div>
                        <div className="text-[11px] text-muted-foreground">{formatDate(s.submittedAt!)} · {formatDuration(s.elapsedMs)}</div>
                      </div>
                      <span className="tnum text-sm">{atts.length ? `${c}/${atts.length}` : "—"}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty className="m-4" title="No sessions yet" description="Completed practice sessions will appear here." />
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Learning notes">
          <ul className="space-y-1.5 text-sm">
            {Object.values(db.learningNotes).map((n) => (
              <li key={n.id} className="flex items-start gap-2">
                <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.needsRetest ? "bg-warning" : "bg-muted-foreground")} />
                <span>{n.note}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Historical results (unverified)">
          {Object.values(db.historical).map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-2 text-sm">
              <div>
                <div>{h.label}</div>
                <div className="text-xs text-muted-foreground">{h.note}</div>
              </div>
              <div className="text-right">
                <div className="tnum">{h.correct}/{h.total}</div>
                <div className="text-[11px] text-muted-foreground">{h.minutes} min</div>
              </div>
            </div>
          ))}
        </Panel>
      </div>
    </Page>
  );
}
