"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight, Info, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Acc, Chip, MasteryBadge, Page, PageHeader, Panel } from "@/components/bits";
import { mutate, useDB } from "@/lib/store";
import { MASTERY_RULES, statsBy, type SkillStats } from "@/lib/mastery";
import { DOMAINS, SECTION_NAMES, type SectionId } from "@/lib/taxonomy";
import { formatDate, formatDuration } from "@/lib/ids";
import { cn } from "@/lib/utils";

function StatLine({ s }: { s: SkillStats | undefined }) {
  if (!s) return <span className="text-xs text-muted-foreground">No attempts</span>;
  return (
    <span className="flex items-center gap-3 text-xs">
      <Acc correct={s.correct} n={s.attempts} />
      <span className="hidden text-muted-foreground md:inline">{s.recentAccuracy !== null ? `recent ${Math.round(s.recentAccuracy * 100)}%` : ""}</span>
    </span>
  );
}

function SkillDetail({ s }: { s: SkillStats }) {
  return (
    <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
      <div className="space-y-0.5">
        <div className="text-muted-foreground">Attempts</div>
        <div className="tnum">{s.attempts} total · {s.uniqueQuestions} unique · {s.independentAttempts} independent</div>
        <div className="tnum">Independent correct (non-guessed): {s.independentCorrect}</div>
      </div>
      <div className="space-y-0.5">
        <div className="text-muted-foreground">Accuracy</div>
        <div className="tnum">Raw {s.rawAccuracy !== null ? `${Math.round(s.rawAccuracy * 100)}%` : "—"} · Weighted {s.weightedAccuracy !== null ? `${Math.round(s.weightedAccuracy * 100)}%` : "—"}</div>
        <div className="tnum">Recent ({s.recentCount}) {s.recentAccuracy !== null ? `${Math.round(s.recentAccuracy * 100)}%` : "—"}</div>
      </div>
      <div className="space-y-0.5">
        <div className="text-muted-foreground">Difficulty</div>
        {(["easy", "medium", "hard"] as const).map((d) => (
          <div key={d} className="flex justify-between capitalize">
            <span>{d}</span>
            <Acc correct={s.difficulty[d].correct} n={s.difficulty[d].attempts} />
          </div>
        ))}
      </div>
      <div className="space-y-0.5">
        <div className="text-muted-foreground">Behavior</div>
        <div className="tnum">Avg time {s.avgTimeMs !== null ? formatDuration(s.avgTimeMs) : "—"}</div>
        <div className="tnum">Confident {s.confidence.confident} · Unsure {s.confidence.unsure} · Guessed {s.confidence.guessed}</div>
        <div>Last practiced {s.lastPracticed ? formatDate(s.lastPracticed) : "—"}</div>
      </div>
      <div className="sm:col-span-2 lg:col-span-4">
        <div className="text-muted-foreground">Why this state</div>
        <ul className="mt-0.5 list-disc pl-4">
          {s.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function SkillTree() {
  const db = useDB()!;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [newSub, setNewSub] = useState<Record<string, string>>({});
  const bySection = useMemo(() => statsBy(db, "section"), [db]);
  const byDomain = useMemo(() => statsBy(db, "domain"), [db]);
  const bySkill = useMemo(() => statsBy(db, "skill"), [db]);
  const bySub = useMemo(() => statsBy(db, "subskill"), [db]);

  const toggle = (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] }));

  const subskillsFor = (skillId: string, defaults: string[]) => {
    const observed = Object.values(db.questions)
      .filter((q) => q.skillId === skillId && q.subskill)
      .map((q) => q.subskill!);
    return Array.from(new Set([...defaults, ...(db.customSubskills[skillId] ?? []), ...observed]));
  };

  return (
    <Page wide>
      <PageHeader title="Skill Tree" description="Section → Domain → Skill → Subskill. Mastery is derived from recorded attempts using transparent rules." />

      <Panel className="mb-4" title={<span className="flex items-center gap-1.5"><Info className="size-3.5" /> Mastery rules</span>}>
        <div className="grid gap-2 text-xs text-muted-foreground md:grid-cols-2">
          <ul className="list-disc space-y-0.5 pl-4">
            <li>Independent attempt (new question, no hints) = weight 1. Repeats and hinted attempts = 0.25.</li>
            <li>Difficulty factor: easy 0.8, medium 1.0, hard 1.25.</li>
            <li>Credit: confident 1, unsure 0.75, <b>guessed 0</b> (correct guesses never raise mastery).</li>
            <li>Invalidated, demo, and ungraded questions are excluded. The unverified 7/10 historical result is excluded.</li>
          </ul>
          <ul className="list-disc space-y-0.5 pl-4">
            <li>Not assessed: evidence weight &lt; {MASTERY_RULES.minEvidence}.</li>
            <li>Weak: weighted accuracy &lt; {MASTERY_RULES.learningAccuracy * 100}%.</li>
            <li>Mastered requires ≥{MASTERY_RULES.masteredAccuracy * 100}% weighted accuracy, ≥{MASTERY_RULES.masteredMinIndependent} independent attempts, ≥{MASTERY_RULES.masteredRecent * 100}% recent weighted accuracy, and ≥2 independent medium/hard correct responses.</li>
            <li>Needs review applies after &gt;{MASTERY_RULES.staleDays} days without independent practice on a mastered skill or a recent accuracy drop of &gt;{MASTERY_RULES.regressionDrop * 100} points. Otherwise the skill remains Learning. These thresholds are study heuristics.</li>
          </ul>
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        {(["math", "rw"] as SectionId[]).map((sec) => (
          <section key={sec} className="rounded-lg border border-border bg-card">
            <header className="flex items-center justify-between border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">{SECTION_NAMES[sec]}</h2>
              <div className="flex items-center gap-2">
                <StatLine s={bySection[sec]} />
                <MasteryBadge state={bySection[sec]?.state ?? "not_assessed"} />
              </div>
            </header>
            <div className="divide-y divide-border">
              {DOMAINS.filter((d) => d.section === sec).map((d) => (
                <div key={d.id}>
                  <div className="flex items-center justify-between bg-muted/30 px-4 py-2">
                    <span className="text-[13px] font-medium">{d.name}</span>
                    <div className="flex items-center gap-2">
                      <StatLine s={byDomain[d.id]} />
                      <MasteryBadge state={byDomain[d.id]?.state ?? "not_assessed"} />
                    </div>
                  </div>
                  <ul>
                    {d.skills.map((sk) => {
                      const st = bySkill[sk.id];
                      const notes = Object.values(db.learningNotes).filter((n) => n.skillId === sk.id);
                      const subs = subskillsFor(sk.id, sk.defaultSubskills);
                      const isOpen = open[sk.id];
                      return (
                        <li key={sk.id} className="border-t border-border/60 first:border-t-0">
                          <button onClick={() => toggle(sk.id)} className="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-muted/30" aria-expanded={isOpen}>
                            <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
                            <span className="min-w-0 flex-1 truncate text-sm">{sk.name}</span>
                            {notes.some((n) => n.needsRetest) && <Chip tone="warning">Retest</Chip>}
                            <StatLine s={st} />
                            <MasteryBadge state={st?.state ?? "not_assessed"} />
                          </button>
                          {isOpen && (
                            <div className="space-y-3 px-4 pb-4 pl-10">
                              {notes.map((n) => (
                                <div key={n.id} className="rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5 text-xs">{n.note}</div>
                              ))}
                              {Object.values(db.historical)
                                .filter((h) => h.skillId === sk.id)
                                .map((h) => (
                                  <div key={h.id} className="rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground">
                                    Historical (unverified, excluded): {h.label} — {h.correct}/{h.total} in {h.minutes} min
                                  </div>
                                ))}
                              {st ? <SkillDetail s={st} /> : <div className="text-xs text-muted-foreground">No graded attempts yet.</div>}
                              <div>
                                <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Subskills</div>
                                {subs.length ? (
                                  <ul className="divide-y divide-border/60 rounded-md border border-border">
                                    {subs.map((sub) => {
                                      const ss = bySub[`${sk.id}::${sub}`];
                                      const custom = (db.customSubskills[sk.id] ?? []).includes(sub) && !sk.defaultSubskills.includes(sub);
                                      return (
                                        <li key={sub} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                                          <span className="flex-1">{sub}</span>
                                          {custom && (
                                            <button
                                              aria-label={`Remove ${sub}`}
                                              className="text-muted-foreground hover:text-foreground"
                                              onClick={() => mutate((x) => ({ ...x, customSubskills: { ...x.customSubskills, [sk.id]: (x.customSubskills[sk.id] ?? []).filter((y) => y !== sub) } }))}
                                            >
                                              <X className="size-3" />
                                            </button>
                                          )}
                                          {ss ? <Acc correct={ss.correct} n={ss.attempts} /> : <span className="text-muted-foreground">—</span>}
                                          <MasteryBadge state={ss?.state ?? "not_assessed"} />
                                        </li>
                                      );
                                    })}
                                  </ul>
                                ) : (
                                  <div className="text-xs text-muted-foreground">No subskills yet.</div>
                                )}
                                <form
                                  className="mt-2 flex gap-2"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const v = (newSub[sk.id] ?? "").trim();
                                    if (!v || subs.includes(v)) return;
                                    mutate((x) => ({ ...x, customSubskills: { ...x.customSubskills, [sk.id]: [...(x.customSubskills[sk.id] ?? []), v] } }));
                                    setNewSub((o) => ({ ...o, [sk.id]: "" }));
                                  }}
                                >
                                  <Input value={newSub[sk.id] ?? ""} onChange={(e) => setNewSub((o) => ({ ...o, [sk.id]: e.target.value }))} placeholder="Add custom subskill" className="h-7 text-xs" />
                                  <Button size="sm" variant="outline" type="submit">
                                    <Plus /> Add
                                  </Button>
                                </form>
                              </div>
                              <Link href={`/practice?skill=${encodeURIComponent(sk.id)}`} className="inline-block text-xs text-brand hover:underline">
                                Practice this skill →
                              </Link>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Page>
  );
}
