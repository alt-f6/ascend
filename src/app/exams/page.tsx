"use client";

import Link from "next/link";
import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { History, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { mutate, useDB } from "@/lib/store";
import { formatDate, uid } from "@/lib/ids";
import { simulatedResults } from "@/lib/exam-report";
import { SCOPE_LABELS } from "@/lib/exam";
import type { ExamRecord } from "@/lib/types";

const TYPE_LABEL: Record<ExamRecord["type"], string> = { official: "Official SAT", bluebook: "Bluebook practice test", other: "Other practice" };

function blank(): ExamRecord {
  return { id: uid("e"), date: new Date().toISOString().slice(0, 10), type: "bluebook", total: 0, math: 0, rw: 0, testNumber: "", notes: "", previouslySeen: false, officialTiming: true };
}

function ExamForm({ initial, onSave }: { initial: ExamRecord; onSave: (e: ExamRecord) => void }) {
  const [f, setF] = useState(initial);
  const valid = f.math >= 200 && f.math <= 800 && f.rw >= 200 && f.rw <= 800 && f.math % 10 === 0 && f.rw % 10 === 0;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs text-muted-foreground">Date<Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground">
        Exam type
        <Select value={f.type} onValueChange={(v) => setF({ ...f, type: v as ExamRecord["type"] })}>
          <SelectTrigger className="mt-1 w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(TYPE_LABEL) as ExamRecord["type"][]).map((k) => <SelectItem key={k} value={k}>{TYPE_LABEL[k]}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <label className="text-xs text-muted-foreground">Math (200–800)<Input type="number" step={10} min={200} max={800} value={f.math || ""} onChange={(e) => { const math = Number(e.target.value) || 0; setF({ ...f, math, total: math + f.rw }); }} className="mt-1" /></label>
      <label className="text-xs text-muted-foreground">Reading & Writing (200–800)<Input type="number" step={10} min={200} max={800} value={f.rw || ""} onChange={(e) => { const rw = Number(e.target.value) || 0; setF({ ...f, rw, total: f.math + rw }); }} className="mt-1" /></label>
      <div className="text-xs text-muted-foreground">Total<div className="tnum mt-1 text-lg font-semibold text-foreground">{f.math + f.rw || "—"}</div></div>
      <label className="text-xs text-muted-foreground">Practice test number<Input value={f.testNumber} onChange={(e) => setF({ ...f, testNumber: e.target.value })} className="mt-1" placeholder="e.g. 4" /></label>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.previouslySeen} onChange={(e) => setF({ ...f, previouslySeen: e.target.checked })} className="accent-[var(--brand)]" /> Questions previously encountered</label>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.officialTiming} onChange={(e) => setF({ ...f, officialTiming: e.target.checked })} className="accent-[var(--brand)]" /> Official time limits followed</label>
      <label className="text-xs text-muted-foreground sm:col-span-2">Notes<Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className="mt-1" rows={2} /></label>
      {!valid && <div className="text-xs text-warning sm:col-span-2">Section scores must be multiples of 10 between 200 and 800.</div>}
      <DialogFooter className="sm:col-span-2">
        <Button disabled={!valid} onClick={() => onSave({ ...f, total: f.math + f.rw })}>Save</Button>
      </DialogFooter>
    </div>
  );
}

export default function ExamHistory() {
  const db = useDB()!;
  const [editing, setEditing] = useState<ExamRecord | null>(null);
  const [del, setDel] = useState<ExamRecord | null>(null);
  const exams = Object.values(db.exams).sort((a, b) => (b.date || "0").localeCompare(a.date || "0"));
  const official = exams.filter((e) => e.type === "official");
  const practice = exams.filter((e) => e.type !== "official");
  const bestOfficial = official.reduce((m, e) => Math.max(m, e.total), 0);
  const latestPractice = practice.find((e) => e.date);
  const target = db.settings.targets.total;
  const simulated = simulatedResults(db);
  const chart = [
    ...exams.filter((e) => e.date).map((e) => ({ date: e.date, official: e.type === "official" ? e.total : null, practice: e.type !== "official" ? e.total : null, simulated: null })),
    ...simulated.filter((r) => r.scope === "full" && r.total !== null).map((r) => ({ date: r.date, official: null, practice: null, simulated: r.total })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <Page wide>
      <PageHeader title="Exam History" description="Official SAT results, Bluebook practice tests, and Ascend simulation estimates, kept separate." actions={<Button size="sm" onClick={() => setEditing(blank())}><Plus /> Record result</Button>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Best official" value={bestOfficial || "—"} sub="Official College Board" />
        <Stat label="Latest practice test" value={latestPractice?.total ?? "—"} sub={latestPractice ? `${formatDate(latestPractice.date)} · unofficial` : "none recorded"} />
        <Stat label="Target" value={target} tone="brand" />
        <Stat label="Gap from best official" value={bestOfficial ? `+${Math.max(0, target - bestOfficial)}` : "—"} />
      </div>
      <Panel className="mb-4" title="Progress toward target">
        <ProgressBar value={bestOfficial ? (bestOfficial - 400) / (target - 400) : 0} />
        <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>400</span><span>Official best {bestOfficial || "—"}</span><span>Target {target}</span></div>
        {chart.length >= 2 ? (
          <div className="mt-4 h-60">
            <ResponsiveContainer>
              <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={11} />
                <YAxis domain={[800, 1600]} stroke="var(--muted-foreground)" fontSize={11} />
                <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", fontSize: 12 }} />
                <ReferenceLine y={target} stroke="var(--brand)" strokeDasharray="4 4" label={{ value: "Target", fill: "var(--brand)", fontSize: 11, position: "insideTopRight" }} />
                <Line dataKey="official" name="Official" stroke="var(--chart-2)" strokeWidth={2} connectNulls dot={{ r: 3 }} isAnimationActive={false} />
                <Line dataKey="practice" name="Bluebook practice" stroke="var(--chart-1)" strokeWidth={2} strokeDasharray="5 3" connectNulls dot={{ r: 3 }} isAnimationActive={false} />
                <Line dataKey="simulated" name="Ascend simulation (estimate)" stroke="var(--chart-4)" strokeWidth={1.5} strokeDasharray="2 3" connectNulls dot={{ r: 3, strokeDasharray: "" }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">Record at least two dated results to see a score history chart.</p>
        )}
      </Panel>
      {exams.length === 0 ? (
        <Empty icon={History} title="No results recorded" />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-2 py-2 font-medium">Type</th>
                <th className="px-2 py-2 font-medium">Total</th>
                <th className="px-2 py-2 font-medium">Math</th>
                <th className="px-2 py-2 font-medium">R&W</th>
                <th className="px-2 py-2 font-medium">Conditions</th>
                <th className="px-2 py-2 font-medium">Notes</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {exams.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2 whitespace-nowrap">{e.date ? formatDate(e.date) : "—"}</td>
                  <td className="px-2"><Chip tone={e.type === "official" ? "success" : "brand"}>{TYPE_LABEL[e.type]}{e.testNumber ? ` #${e.testNumber}` : ""}</Chip></td>
                  <td className="tnum px-2 font-semibold">{e.total}</td>
                  <td className="tnum px-2">{e.math}</td>
                  <td className="tnum px-2">{e.rw}</td>
                  <td className="px-2 text-xs text-muted-foreground">{e.officialTiming ? "Official timing" : "Untimed/modified"}{e.previouslySeen ? " · seen before" : ""}</td>
                  <td className="max-w-60 truncate px-2 text-xs text-muted-foreground" title={e.notes}>{e.notes}</td>
                  <td className="px-2 text-right whitespace-nowrap">
                    <Button size="icon-xs" variant="ghost" aria-label="Edit" onClick={() => setEditing(e)}><Pencil /></Button>
                    <Button size="icon-xs" variant="ghost" aria-label="Delete" onClick={() => setDel(e)}><Trash2 /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Panel className="mt-4" title="Ascend simulations (estimated, unofficial)" bodyClassName="p-0">
        {simulated.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">
            Completed adaptive tests from <Link href="/tests" className="underline">Practice Tests</Link> appear here. They are simulation estimates, never official or Bluebook scores.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Test</th>
                  <th className="px-2 py-2 font-medium">Est. total</th>
                  <th className="px-2 py-2 font-medium">Est. math</th>
                  <th className="px-2 py-2 font-medium">Est. R&W</th>
                  <th className="px-2 py-2 font-medium">Conditions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {simulated.map((r) => (
                  <tr key={r.runId}>
                    <td className="px-4 py-2 whitespace-nowrap">{formatDate(r.date)}</td>
                    <td className="px-2"><Link href={`/tests/results/${r.runId}`} className="hover:underline">{r.title}</Link> <Chip>Ascend simulation</Chip></td>
                    <td className="tnum px-2 font-semibold">{r.total ?? "—"}</td>
                    <td className="tnum px-2">{r.math ?? "—"}</td>
                    <td className="tnum px-2">{r.rw ?? "—"}</td>
                    <td className="px-2 text-xs text-muted-foreground">{SCOPE_LABELS[r.scope]} · {r.mode === "strict" ? "strict timing" : "untimed"}{r.irregular && r.mode === "strict" ? " · timing irregularities" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader><DialogTitle>{editing && db.exams[editing.id] ? "Edit result" : "Record result"}</DialogTitle></DialogHeader>
          {editing && <ExamForm key={editing.id} initial={editing} onSave={(e) => { mutate((d) => ({ ...d, exams: { ...d.exams, [e.id]: e } })); setEditing(null); }} />}
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this result?</AlertDialogTitle>
            <AlertDialogDescription>{del && `${TYPE_LABEL[del.type]} — ${del.total}`}. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { const id = del!.id; mutate((d) => { const exams2 = { ...d.exams }; delete exams2[id]; return { ...d, exams: exams2 }; }); setDel(null); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
