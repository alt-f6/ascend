"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Empty, Page, PageHeader, Panel, Stat } from "@/components/bits";
import { useDB } from "@/lib/store";
import {
  confidenceVsAccuracy,
  daily,
  errorDistribution,
  filterAttempts,
  groupAccuracy,
  MIN_SAMPLE,
  mistakeCounts,
  recentImprovement,
  vocabCounts,
  vocabGrowth,
  type AnalyticsFilter,
  type Bucket,
} from "@/lib/analytics";
import { DOMAINS, SECTION_NAMES, SKILLS, domainLabel, skillLabel, type SectionId } from "@/lib/taxonomy";
import { formatDuration } from "@/lib/ids";
import { ERROR_LABELS, type Difficulty } from "@/lib/types";

const ALL = "__all";
const tooltipStyle = { background: "var(--popover)", border: "1px solid var(--border)", fontSize: 12, borderRadius: 6 };

function AccuracyBars({ buckets, label }: { buckets: Bucket[]; label: (k: string) => string }) {
  if (!buckets.length) return <div className="text-xs text-muted-foreground">No data for this filter.</div>;
  const sorted = [...buckets].sort((a, b) => (a.accuracy ?? 2) - (b.accuracy ?? 2) || b.n - a.n);
  return (
    <ul className="space-y-2">
      {sorted.map((b) => (
        <li key={b.key} className="text-xs">
          <div className="mb-0.5 flex justify-between gap-2">
            <span className="truncate">{label(b.key)}</span>
            <span className="tnum shrink-0 text-muted-foreground">
              {b.accuracy !== null ? <span className="text-foreground">{Math.round(b.accuracy * 100)}%</span> : <span title={`Needs at least ${MIN_SAMPLE} attempts`}>insufficient data</span>} · n={b.n}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            {b.accuracy !== null && (
              <div className="h-full rounded-full" style={{ width: `${b.accuracy * 100}%`, background: b.accuracy >= 0.85 ? "var(--success)" : b.accuracy >= 0.6 ? "var(--warning)" : "var(--error)" }} />
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function Analytics() {
  const db = useDB()!;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [section, setSection] = useState(ALL);
  const [domain, setDomain] = useState(ALL);
  const [skill, setSkill] = useState(ALL);
  const [difficulty, setDifficulty] = useState(ALL);
  const [source, setSource] = useState(ALL);

  const filter: AnalyticsFilter = {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(section !== ALL ? { section: section as SectionId } : {}),
    ...(domain !== ALL ? { domainId: domain } : {}),
    ...(skill !== ALL ? { skillId: skill } : {}),
    ...(difficulty !== ALL ? { difficulty: difficulty as Difficulty } : {}),
    ...(source !== ALL ? { source } : {}),
  };
  const key = JSON.stringify(filter);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const activity = useMemo(() => filterAttempts(db, filter, true), [db, key]);
  const items = useMemo(() => activity.filter(({ a }) => a.correct !== null), [activity]);
  const days = useMemo(() => daily(activity), [activity]);
  const sources = Array.from(new Set(Object.values(db.questions).filter((q) => q.sourceType !== "sample").map((q) => q.sourceName)));
  const correct = items.filter((x) => x.a.correct).length;
  const guesses = items.filter((x) => x.a.confidence === "guessed").length;
  const avgTime = items.length ? items.reduce((s, x) => s + x.a.timeMs, 0) / items.length : 0;
  const improvement = recentImprovement(items);
  const conf = confidenceVsAccuracy(items);
  const errors = errorDistribution(db);
  const mc = mistakeCounts(db);
  const vc = vocabCounts(db);
  const vg = vocabGrowth(db);
  const timeBySkill = groupAccuracy(items, ({ q }) => q.skillId).map((b) => ({ name: skillLabel(b.key), avg: Math.round(b.timeMs / b.n / 1000), n: b.n }));

  return (
    <Page wide>
      <PageHeader title="Analytics" description={`Accuracy uses graded attempts and appears at n=${MIN_SAMPLE} or more. Demo and invalidated questions are excluded.`} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36 text-xs" aria-label="From date" />
        <span className="text-xs text-muted-foreground">to</span>
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36 text-xs" aria-label="To date" />
        {[
          { v: section, set: (x: string) => { setSection(x); setDomain(ALL); setSkill(ALL); }, ph: "All sections", opts: (["math", "rw"] as SectionId[]).map((s) => ({ value: s, label: SECTION_NAMES[s] })) },
          { v: domain, set: (x: string) => { setDomain(x); setSkill(ALL); }, ph: "All domains", opts: DOMAINS.filter((d) => section === ALL || d.section === section).map((d) => ({ value: d.id, label: d.name })) },
          { v: skill, set: setSkill, ph: "All skills", opts: SKILLS.filter((s) => (section === ALL || s.section === section) && (domain === ALL || s.domainId === domain)).map((s) => ({ value: s.id, label: s.name })) },
          { v: difficulty, set: setDifficulty, ph: "Any difficulty", opts: ["easy", "medium", "hard"].map((d) => ({ value: d, label: d })) },
          { v: source, set: setSource, ph: "Any source", opts: sources.map((s) => ({ value: s, label: s })) },
        ].map((f, i) => (
          <Select key={i} value={f.v} onValueChange={f.set}>
            <SelectTrigger size="sm" className="h-8 text-xs capitalize"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{f.ph}</SelectItem>
              {f.opts.map((o) => <SelectItem key={o.value} value={o.value} className="capitalize">{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        ))}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Graded attempts" value={items.length} />
        <Stat label="Accuracy" value={items.length >= MIN_SAMPLE ? `${Math.round((correct / items.length) * 100)}%` : "—"} sub={`n=${items.length}`} />
        <Stat label="Avg solving time" value={items.length ? formatDuration(avgTime) : "—"} />
        <Stat label="Guessing frequency" value={items.length >= MIN_SAMPLE ? `${Math.round((guesses / items.length) * 100)}%` : "—"} sub={`${guesses} guesses`} />
        <Stat label="Mistake resolution" value={mc.total ? `${Math.round((mc.resolved / mc.total) * 100)}%` : "—"} sub={`${mc.resolved}/${mc.total}`} />
        <Stat
          label="Recent improvement"
          value={improvement ? `${improvement.recent >= improvement.previous ? "+" : ""}${Math.round((improvement.recent - improvement.previous) * 100)} pts` : "—"}
          sub={improvement ? `last ${improvement.n} vs previous ${improvement.n}` : "needs 40+ attempts"}
          tone={improvement ? (improvement.recent >= improvement.previous ? "success" : "error") : undefined}
        />
      </div>

      {activity.length === 0 ? (
        <Empty icon={BarChart3} title="No practice data yet" description="Complete practice sessions to populate analytics." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Daily question volume">
            <div className="h-48">
              <ResponsiveContainer>
                <BarChart data={days} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" fontSize={10} stroke="var(--muted-foreground)" />
                  <YAxis allowDecimals={false} fontSize={10} stroke="var(--muted-foreground)" />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--muted)" }} />
                  <Bar dataKey="questions" name="Questions" fill="var(--chart-1)" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <Panel title="Active study time (question time, minutes)">
            <div className="h-48">
              <ResponsiveContainer>
                <BarChart data={days} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" fontSize={10} stroke="var(--muted-foreground)" />
                  <YAxis allowDecimals={false} fontSize={10} stroke="var(--muted-foreground)" />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--muted)" }} />
                  <Bar dataKey="minutes" name="Minutes" fill="var(--chart-2)" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <Panel title={`Accuracy over time (days with n ≥ ${MIN_SAMPLE})`}>
            {days.filter((d) => d.accuracy !== null).length >= 2 ? (
              <div className="h-48">
                <ResponsiveContainer>
                  <LineChart data={days.filter((d) => d.accuracy !== null).map((d) => ({ ...d, pct: Math.round(d.accuracy! * 100) }))} margin={{ top: 4, right: 8, bottom: 0, left: -24 }}>
                    <CartesianGrid stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="date" fontSize={10} stroke="var(--muted-foreground)" />
                    <YAxis domain={[0, 100]} fontSize={10} stroke="var(--muted-foreground)" />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v, _n, p) => [`${v}% (n=${(p.payload as { graded: number }).graded})`, "Accuracy"]} />
                    <Line dataKey="pct" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">Needs at least two days with {MIN_SAMPLE}+ graded attempts.</div>
            )}
          </Panel>
          <Panel title="Accuracy by section">
            <AccuracyBars buckets={groupAccuracy(items, ({ q }) => q.section)} label={(k) => SECTION_NAMES[k as SectionId]} />
            <div className="mt-4 mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">By difficulty</div>
            <AccuracyBars buckets={groupAccuracy(items, ({ q }) => q.difficulty)} label={(k) => k[0].toUpperCase() + k.slice(1)} />
          </Panel>
          <Panel title="Accuracy by domain">
            <AccuracyBars buckets={groupAccuracy(items, ({ q }) => q.domainId)} label={domainLabel} />
          </Panel>
          <Panel title="Accuracy by skill">
            <AccuracyBars buckets={groupAccuracy(items, ({ q }) => q.skillId)} label={skillLabel} />
          </Panel>
          <Panel title="Accuracy by subskill">
            <AccuracyBars
              buckets={groupAccuracy(items.filter((x) => x.q.subskill), ({ q }) => `${q.skillId}::${q.subskill}`)}
                label={(k) => `${k.slice(k.indexOf("::") + 2)} (${skillLabel(k.slice(0, k.indexOf("::")))})`}
            />
          </Panel>
          <Panel title="Average solving time by skill">
            <ul className="space-y-1.5 text-xs">
              {timeBySkill.sort((a, b) => b.avg - a.avg).map((t) => (
                <li key={t.name} className="flex justify-between gap-2">
                  <span className="truncate">{t.name}</span>
                  <span className="tnum text-muted-foreground"><span className="text-foreground">{formatDuration(t.avg * 1000)}</span> · n={t.n}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Confidence vs accuracy">
            <table className="w-full text-xs">
              <thead className="text-muted-foreground"><tr><th className="py-1 text-left font-medium">Confidence</th><th className="text-right font-medium">Attempts</th><th className="text-right font-medium">Accuracy</th></tr></thead>
              <tbody>
                {conf.map((c) => (
                  <tr key={c.confidence} className="border-t border-border">
                    <td className="py-1.5 capitalize">{c.confidence}</td>
                    <td className="tnum text-right">{c.n}</td>
                    <td className="tnum text-right">{c.accuracy !== null ? `${Math.round(c.accuracy * 100)}%` : <span className="text-muted-foreground">n&lt;{MIN_SAMPLE}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-muted-foreground">Well-calibrated: confident ≫ unsure ≫ guessed. High “guessed” accuracy suggests under-confidence; low “confident” accuracy signals careless errors.</p>
          </Panel>
          <Panel title="Error types (Mistake Journal)">
            {errors.length ? (
              <ul className="space-y-1.5 text-xs">
                {errors.map((e) => (
                  <li key={e.type} className="flex items-center gap-2">
                    <span className="w-40 truncate">{e.type === "unclassified" ? "Unclassified" : ERROR_LABELS[e.type]}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-error" style={{ width: `${(e.n / Math.max(...errors.map((x) => x.n))) * 100}%` }} />
                    </div>
                    <span className="tnum w-6 text-right">{e.n}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-xs text-muted-foreground">No mistakes recorded.</div>
            )}
          </Panel>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Vocabulary growth">
          {vg.length >= 2 ? (
            <div className="h-48">
              <ResponsiveContainer>
                <LineChart data={vg} margin={{ top: 4, right: 8, bottom: 0, left: -24 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="date" fontSize={10} stroke="var(--muted-foreground)" />
                  <YAxis allowDecimals={false} fontSize={10} stroke="var(--muted-foreground)" />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Line dataKey="words" name="Total words" stroke="var(--chart-5)" strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">{vc.total} word(s). Growth chart appears after words are added on two or more days.</div>
          )}
        </Panel>
        <Panel title="Vocabulary retention">
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div><div className="text-xs text-muted-foreground">Recall rate</div><div className="tnum text-xl font-semibold">{vc.retention === null ? "—" : `${Math.round(vc.retention * 100)}%`}</div><div className="text-[11px] text-muted-foreground">n={vc.reviews}</div></div>
            <div><div className="text-xs text-muted-foreground">Mastered</div><div className="tnum text-xl font-semibold">{vc.mastered}</div><div className="text-[11px] text-muted-foreground">of {vc.total}</div></div>
            <div><div className="text-xs text-muted-foreground">Difficult</div><div className="tnum text-xl font-semibold">{vc.difficult}</div><div className="text-[11px] text-muted-foreground">2+ lapses or low ease</div></div>
          </div>
        </Panel>
      </div>
    </Page>
  );
}
