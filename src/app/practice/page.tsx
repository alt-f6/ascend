"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { BookOpen, Clock, FileWarning, Library, Play, Shuffle, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Chip, Empty, Page, PageHeader, Panel } from "@/components/bits";
import { useDB } from "@/lib/store";
import { discardSession, startCustomSession, startSetSession } from "@/lib/actions";
import { isExamOnly } from "@/lib/exam";
import { formatDate, formatDuration } from "@/lib/ids";
import { DOMAINS, SECTION_NAMES, SKILLS, skillLabel, type SectionId } from "@/lib/taxonomy";
import { remainingMs, sessionAttempts } from "@/lib/session";
import { attemptOutcomes } from "@/lib/analytics";
import type { DB, Difficulty, PracticeSet, QuestionType, SetMode } from "@/lib/types";
import { cn } from "@/lib/utils";

const ALL = "__all";

function FilterSelect({ value, onChange, placeholder, options }: { value: string; onChange: (v: string) => void; placeholder: string; options: { value: string; label: string }[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className="h-8 min-w-32 text-xs">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{placeholder}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function setSummary(db: DB, set: PracticeSet) {
  const sessions = Object.values(db.sessions).filter((s) => s.setId === set.id);
  const done = sessions.filter((s) => s.status === "submitted");
  const inProgress = sessions.find((s) => s.status === "in_progress");
  let best: number | null = null;
  let last: string | null = null;
  for (const s of done) {
    const { correct, graded } = attemptOutcomes(db, sessionAttempts(db, s.id));
    if (graded) {
      const acc = correct / graded;
      best = best === null ? acc : Math.max(best, acc);
    }
    if (!last || (s.submittedAt ?? "") > last) last = s.submittedAt ?? null;
  }
  const diff: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  for (const qid of set.questionIds) {
    const q = db.questions[qid];
    if (q) diff[q.difficulty]++;
  }
  return { attempts: done.length, inProgress, best, last, diff, status: inProgress ? "in_progress" : done.length ? "completed" : "not_started" };
}

function DiffBar({ diff }: { diff: Record<Difficulty, number> }) {
  const total = diff.easy + diff.medium + diff.hard || 1;
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-1.5 w-20 overflow-hidden rounded-full bg-muted" title={`Easy ${diff.easy} · Medium ${diff.medium} · Hard ${diff.hard}`}>
        <div className="bg-success" style={{ width: `${(diff.easy / total) * 100}%` }} />
        <div className="bg-warning" style={{ width: `${(diff.medium / total) * 100}%` }} />
        <div className="bg-error" style={{ width: `${(diff.hard / total) * 100}%` }} />
      </div>
      <span className="tnum text-[11px] text-muted-foreground">
        {diff.easy}/{diff.medium}/{diff.hard}
      </span>
    </div>
  );
}

function LibraryInner() {
  const db = useDB()!;
  const router = useRouter();
  const params = useSearchParams();
  const [section, setSection] = useState<string>(ALL);
  const [domain, setDomain] = useState<string>(ALL);
  const [skill, setSkill] = useState<string>(params.get("skill") ?? ALL);
  const [subskill, setSubskill] = useState<string>(ALL);
  const [difficulty, setDifficulty] = useState<string>(ALL);
  const [qtype, setQtype] = useState<string>(ALL);
  const [source, setSource] = useState<string>(ALL);
  const [status, setStatus] = useState<string>(ALL);
  const [customCount, setCustomCount] = useState(10);
  const [customMode, setCustomMode] = useState<SetMode>("learning");
  const [customMinutes, setCustomMinutes] = useState<string>("");
  const [preferUnseen, setPreferUnseen] = useState(true);

  const sources = useMemo(() => Array.from(new Set(Object.values(db.sets).map((s) => s.sourceName))), [db.sets]);
  const subskills = useMemo(
    () => Array.from(new Set(Object.values(db.questions).filter((q) => skill === ALL || q.skillId === skill).map((q) => q.subskill).filter((x): x is string => Boolean(x)))),
    [db.questions, skill],
  );

  const qMatches = (qid: string) => {
    const q = db.questions[qid];
    if (!q || q.invalidated || isExamOnly(q)) return false;
    if (section !== ALL && q.section !== section) return false;
    if (domain !== ALL && q.domainId !== domain) return false;
    if (skill !== ALL && q.skillId !== skill) return false;
    if (subskill !== ALL && q.subskill !== subskill) return false;
    if (difficulty !== ALL && q.difficulty !== difficulty) return false;
    if (qtype !== ALL && q.type !== (qtype as QuestionType)) return false;
    if (source !== ALL && q.sourceName !== source) return false;
    return true;
  };

  const sets = Object.values(db.sets)
    .filter((s) => !s.generated)
    .map((s) => ({ set: s, sum: setSummary(db, s) }))
    .filter(({ set, sum }) => set.questionIds.some(qMatches) && (status === ALL || sum.status === status))
    .sort((a, b) => b.set.importedAt.localeCompare(a.set.importedAt));

  const pool = Object.values(db.questions).filter((q) => qMatches(q.id));
  const attempted = new Set(Object.values(db.attempts).map((a) => a.questionId));
  const inProgress = Object.values(db.sessions).filter((s) => s.status === "in_progress");
  const openMistakes = Object.values(db.mistakes).filter((m) => m.status !== "resolved" && db.questions[m.questionId] && !db.questions[m.questionId].invalidated);

  const start = (setId: string, timed: boolean) => {
    const id = startSetSession(setId, timed);
    if (id) router.push(`/practice/${id}`);
  };

  const startCustom = () => {
    const unseen = pool.filter((q) => !attempted.has(q.id));
    const seen = pool.filter((q) => attempted.has(q.id));
    const shuffle = <T,>(xs: T[]) => xs.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const picked = (preferUnseen ? [...shuffle(unseen), ...shuffle(seen)] : shuffle(pool)).slice(0, customCount).map((q) => q.id);
    const minutes = customMinutes ? Number(customMinutes) : null;
    const title = skill !== ALL ? `Custom — ${skillLabel(skill)}` : section !== ALL ? `Custom — ${SECTION_NAMES[section as SectionId]}` : "Custom mixed practice";
    const id = startCustomSession({ title, questionIds: picked, mode: minutes ? "timed" : customMode, kind: "custom", timeLimitMinutes: minutes && minutes > 0 ? minutes : null });
    if (id) router.push(`/practice/${id}`);
  };

  const startMistakes = () => {
    const now = Date.now();
    const due = openMistakes.sort((a, b) => a.nextReviewAt.localeCompare(b.nextReviewAt));
    const ids = (due.filter((m) => new Date(m.nextReviewAt).getTime() <= now).length ? due.filter((m) => new Date(m.nextReviewAt).getTime() <= now) : due)
      .slice(0, 15)
      .map((m) => m.questionId);
    const id = startCustomSession({ title: "Mistake review", questionIds: ids, mode: "timed", kind: "mistakes", timeLimitMinutes: null });
    if (id) router.push(`/practice/${id}`);
  };

  const filtersActive = [section, domain, skill, subskill, difficulty, qtype, source, status].some((v) => v !== ALL);

  return (
    <Page wide>
      <PageHeader
        title="Practice Library"
        description="Imported sets, custom drills from your question bank, and mistake retests."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/import">
              <Upload /> Import set
            </Link>
          </Button>
        }
      />

      {inProgress.length > 0 && (
        <Panel title="In progress" className="mb-4" bodyClassName="p-0">
          <ul className="divide-y divide-border">
            {inProgress.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{s.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {Object.values(s.responses).filter((r) => r.answer?.trim()).length}/{s.questionIds.length} answered · {formatDuration(s.elapsedMs)} active
                    {s.timeLimitMs ? ` · ${formatDuration(remainingMs(s) ?? 0)} left` : ""}
                  </div>
                </div>
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => discardSession(s.id)} title="Discard this unfinished session (no attempts are recorded)">
                  <Trash2 />
                </Button>
                <Button size="sm" asChild>
                  <Link href={`/practice/${s.id}`}>Resume</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FilterSelect value={section} onChange={(v) => { setSection(v); setDomain(ALL); setSkill(ALL); }} placeholder="All sections" options={[{ value: "math", label: "Math" }, { value: "rw", label: "Reading & Writing" }]} />
        <FilterSelect
          value={domain}
          onChange={(v) => { setDomain(v); setSkill(ALL); }}
          placeholder="All domains"
          options={DOMAINS.filter((d) => section === ALL || d.section === section).map((d) => ({ value: d.id, label: d.name }))}
        />
        <FilterSelect
          value={skill}
          onChange={(v) => { setSkill(v); setSubskill(ALL); }}
          placeholder="All skills"
          options={SKILLS.filter((s) => (section === ALL || s.section === section) && (domain === ALL || s.domainId === domain)).map((s) => ({ value: s.id, label: s.name }))}
        />
        <FilterSelect value={subskill} onChange={setSubskill} placeholder="All subskills" options={subskills.map((s) => ({ value: s, label: s }))} />
        <FilterSelect value={difficulty} onChange={setDifficulty} placeholder="Any difficulty" options={["easy", "medium", "hard"].map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) }))} />
        <FilterSelect value={qtype} onChange={setQtype} placeholder="Any type" options={[{ value: "mcq", label: "Multiple choice" }, { value: "spr", label: "Student-produced" }]} />
        <FilterSelect value={source} onChange={setSource} placeholder="Any source" options={sources.map((s) => ({ value: s, label: s }))} />
        <FilterSelect value={status} onChange={setStatus} placeholder="Any status" options={[{ value: "not_started", label: "Not started" }, { value: "in_progress", label: "In progress" }, { value: "completed", label: "Completed" }]} />
        {filtersActive && (
          <Button variant="ghost" size="sm" onClick={() => { setSection(ALL); setDomain(ALL); setSkill(ALL); setSubskill(ALL); setDifficulty(ALL); setQtype(ALL); setSource(ALL); setStatus(ALL); }}>
            Clear
          </Button>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div>
          {Object.keys(db.sets).length === 0 ? (
            <Empty
              icon={Library}
              title="No practice sets yet"
              description="Generate a targeted set with an AI assistant using the provided prompt, then import the JSON. You can also load a demo set to try the practice engine."
              action={<Button asChild><Link href="/import">Go to Import</Link></Button>}
            />
          ) : sets.length === 0 ? (
            <Empty title="No sets match these filters" />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Set</th>
                    <th className="px-2 py-2 font-medium">Qs</th>
                    <th className="px-2 py-2 font-medium">Time</th>
                    <th className="px-2 py-2 font-medium">E/M/H</th>
                    <th className="px-2 py-2 font-medium">Attempts</th>
                    <th className="px-2 py-2 font-medium">Best</th>
                    <th className="px-2 py-2 font-medium">Last</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sets.map(({ set, sum }) => (
                    <tr key={set.id} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{set.title}</span>
                          {sum.status === "completed" && <Chip tone="success">Completed</Chip>}
                          {sum.status === "in_progress" && <Chip tone="brand">In progress</Chip>}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span>{set.section === "mixed" ? "Mixed" : SECTION_NAMES[set.section]}</span>·<span>{set.mode}</span>·<span>{set.sourceName}</span>
                          {set.sourceType === "sample" ? <Chip>Demo · excluded from stats</Chip> : set.sourceType !== "official" ? <Chip tone="warning">Unofficial</Chip> : null}
                        </div>
                      </td>
                      <td className="tnum px-2">{set.questionIds.length}</td>
                      <td className="tnum px-2 text-muted-foreground">{set.timeLimitMinutes ? `${set.timeLimitMinutes}m` : "—"}</td>
                      <td className="px-2"><DiffBar diff={sum.diff} /></td>
                      <td className="tnum px-2">{sum.attempts}</td>
                      <td className="tnum px-2">{sum.best === null ? "—" : `${Math.round(sum.best * 100)}%`}</td>
                      <td className="px-2 text-xs text-muted-foreground whitespace-nowrap">{sum.last ? formatDate(sum.last) : "—"}</td>
                      <td className="px-4 text-right whitespace-nowrap">
                        {sum.inProgress ? (
                          <Button size="sm" asChild>
                            <Link href={`/practice/${sum.inProgress.id}`}>Resume</Link>
                          </Button>
                        ) : (
                          <div className="flex justify-end gap-1">
                            {set.timeLimitMinutes && (
                              <Button size="sm" variant="ghost" onClick={() => start(set.id, false)} title="Start without timer">
                                Untimed
                              </Button>
                            )}
                            <Button size="sm" onClick={() => start(set.id, true)}>
                              <Play /> {set.timeLimitMinutes ? "Start timed" : "Start"}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <Panel title={<span className="flex items-center gap-1.5"><Shuffle className="size-3.5" /> Custom practice</span>}>
            <p className="text-xs text-muted-foreground">
              Draws from <span className="tnum text-foreground">{pool.length}</span> question(s) matching the filters ({pool.filter((q) => !attempted.has(q.id)).length} unseen).
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="text-[11px] text-muted-foreground">
                Questions
                <Input type="number" min={1} max={100} value={customCount} onChange={(e) => setCustomCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} className="mt-1 h-8" />
              </label>
              <label className="text-[11px] text-muted-foreground">
                Time limit (min)
                <Input type="number" min={0} placeholder="none" value={customMinutes} onChange={(e) => setCustomMinutes(e.target.value)} className="mt-1 h-8" />
              </label>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {(["learning", "diagnostic"] as const).map((m) => (
                <button key={m} onClick={() => setCustomMode(m)} className={cn("rounded border px-2 py-1 text-xs", customMode === m ? "border-brand text-brand" : "border-border text-muted-foreground")}>
                  {m === "learning" ? "Learning (labels, hints)" : "Diagnostic (hidden labels)"}
                </button>
              ))}
            </div>
            <label className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" checked={preferUnseen} onChange={(e) => setPreferUnseen(e.target.checked)} className="accent-[var(--brand)]" /> Prefer unseen questions
            </label>
            <Button className="mt-3 w-full" disabled={pool.length === 0} onClick={startCustom}>
              <Play /> Start {Math.min(customCount, pool.length)} questions
            </Button>
          </Panel>
          <Panel title={<span className="flex items-center gap-1.5"><FileWarning className="size-3.5" /> Mistake review</span>}>
            <p className="text-xs text-muted-foreground">
              {openMistakes.length ? `${openMistakes.length} unresolved mistake(s). Labels and answers stay hidden until you submit.` : "No unresolved mistakes."}
            </p>
            <Button className="mt-3 w-full" variant="outline" disabled={!openMistakes.length} onClick={startMistakes}>
              Start retest (up to 15)
            </Button>
          </Panel>
          <Panel title={<span className="flex items-center gap-1.5"><BookOpen className="size-3.5" /> Vocabulary practice</span>}>
            <p className="text-xs text-muted-foreground">Spaced-repetition flashcards with five card modes.</p>
            <Button className="mt-3 w-full" variant="outline" asChild>
              <Link href="/vocabulary?tab=review">Open flashcards</Link>
            </Button>
          </Panel>
          <div className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
            <Clock className="size-3" /> Sessions autosave and recover after refresh.
          </div>
        </div>
      </div>
    </Page>
  );
}

export default function PracticeLibrary() {
  return (
    <Suspense>
      <LibraryInner />
    </Suspense>
  );
}
