"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Circle, Plus, SkipForward, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Chip, Empty, Page, PageHeader, Panel, ProgressBar, Stat } from "@/components/bits";
import { mutate, useDB } from "@/lib/store";
import { daysUntil, formatDate, localDate, uid } from "@/lib/ids";
import { generateDailyPlan, recommendations } from "@/lib/planner";
import { TASK_TYPE_LABELS, type StudyTask, type TaskType } from "@/lib/types";
import { cn } from "@/lib/utils";

function shift(date: string, days: number) {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y, m - 1, d + days));
}

export default function Planner() {
  const db = useDB()!;
  const [date, setDate] = useState(() => localDate());
  const [title, setTitle] = useState("");
  const [type, setType] = useState<TaskType>("practice");
  const [dur, setDur] = useState(30);
  const [prio, setPrio] = useState<StudyTask["priority"]>("medium");
  const isToday = date === localDate();
  const tasks = Object.values(db.tasks)
    .filter((t) => t.date === date)
    .sort((a, b) => ({ high: 0, medium: 1, low: 2 })[a.priority] - ({ high: 0, medium: 1, low: 2 })[b.priority]);
  const planned = tasks.filter((t) => t.status !== "skipped").reduce((s, t) => s + t.durationMin, 0);
  const doneMin = tasks.filter((t) => t.status === "done").reduce((s, t) => s + t.durationMin, 0);
  const days = daysUntil(db.settings.examDate);
  const recs = recommendations(db);

  const setTask = (t: StudyTask, p: Partial<StudyTask>) => mutate((d) => ({ ...d, tasks: { ...d.tasks, [t.id]: { ...t, ...p } } }));

  return (
    <Page wide>
      <PageHeader
        title="Study Plan"
        description={`Rule-based daily plan from exam date (${days} days left), due reviews, unresolved mistakes, and weak skills.`}
        actions={
          isToday && (
            <Button
              size="sm"
              onClick={() => {
                mutate((d) => generateDailyPlan(d));
                toast.success("Today's plan generated (manual tasks kept)");
              }}
            >
              <Sparkles /> Generate today&apos;s plan
            </Button>
          )
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Days to exam" value={Math.max(0, days)} tone="brand" />
        <Stat label="Planned" value={`${planned} min`} sub={`budget ${db.settings.dailyStudyMinutes} min`} />
        <Stat label="Completed" value={`${doneMin} min`} tone="success" />
        <Stat label="Tasks" value={`${tasks.filter((t) => t.status === "done").length}/${tasks.length}`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Panel
          title={
            <span className="flex items-center gap-2">
              <button aria-label="Previous day" onClick={() => setDate(shift(date, -1))} className="rounded p-0.5 hover:bg-muted"><ChevronLeft className="size-4" /></button>
              {isToday ? "Today" : formatDate(date)}
              <button aria-label="Next day" onClick={() => setDate(shift(date, 1))} className="rounded p-0.5 hover:bg-muted"><ChevronRight className="size-4" /></button>
              {!isToday && <button onClick={() => setDate(localDate())} className="text-xs text-brand">Today</button>}
            </span>
          }
          action={
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              Daily budget
              <Input
                type="number"
                min={0}
                max={720}
                value={db.settings.dailyStudyMinutes}
                onChange={(e) => mutate((d) => ({ ...d, settings: { ...d.settings, dailyStudyMinutes: Math.max(0, Math.min(720, Number(e.target.value) || 0)) } }))}
                className="h-7 w-16 text-xs"
              />
              min
            </span>
          }
        >
          <ProgressBar value={planned ? doneMin / planned : 0} tone="success" className="mb-4" />
          {tasks.length === 0 ? (
            <Empty title="No tasks for this day" description={isToday ? "Generate a plan or add tasks manually." : "Add tasks manually to plan ahead."} />
          ) : (
            <ul className="divide-y divide-border">
              {tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-3 py-2.5">
                  <button aria-label={t.status === "done" ? "Mark as to do" : "Mark as done"} onClick={() => setTask(t, { status: t.status === "done" ? "todo" : "done" })}>
                    {t.status === "done" ? <CheckCircle2 className="size-5 text-success" /> : <Circle className="size-5 text-muted-foreground" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-sm", t.status !== "todo" && "text-muted-foreground line-through")}>{t.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Chip>{TASK_TYPE_LABELS[t.type]}</Chip>
                      <Chip tone={t.priority === "high" ? "error" : t.priority === "medium" ? "warning" : undefined}>{t.priority}</Chip>
                      {t.auto && <span>auto</span>}
                      {t.reason && <span className="truncate">{t.reason}</span>}
                    </div>
                  </div>
                  <Input type="number" min={5} max={300} value={t.durationMin} onChange={(e) => setTask(t, { durationMin: Math.max(0, Number(e.target.value) || 0) })} className="h-7 w-16 text-xs" aria-label="Duration (minutes)" />
                  {t.link && <Link href={t.link} className="text-xs text-brand hover:underline">Open</Link>}
                  <Button size="icon-xs" variant="ghost" aria-label="Skip" title="Skip" onClick={() => setTask(t, { status: t.status === "skipped" ? "todo" : "skipped" })}><SkipForward /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Delete" onClick={() => mutate((d) => { const tasks2 = { ...d.tasks }; delete tasks2[t.id]; return { ...d, tasks: tasks2 }; })}><Trash2 /></Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              const id = uid("t");
              mutate((d) => ({ ...d, tasks: { ...d.tasks, [id]: { id, date, title: title.trim(), type, durationMin: dur, status: "todo", priority: prio, link: null, auto: false } } }));
              setTitle("");
            }}
          >
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task…" className="h-8 min-w-48 flex-1 text-xs" />
            <Select value={type} onValueChange={(v) => setType(v as TaskType)}>
              <SelectTrigger size="sm" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(TASK_TYPE_LABELS) as TaskType[]).map((k) => <SelectItem key={k} value={k}>{TASK_TYPE_LABELS[k]}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={prio} onValueChange={(v) => setPrio(v as StudyTask["priority"])}>
              <SelectTrigger size="sm" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
            <Input type="number" min={5} max={300} value={dur} onChange={(e) => setDur(Number(e.target.value) || 30)} className="h-8 w-16 text-xs" aria-label="Minutes" />
            <Button size="sm" type="submit" disabled={!title.trim()}><Plus /> Add</Button>
          </form>
        </Panel>
        <Panel title="Why these recommendations">
          <ul className="space-y-3">
            {recs.map((r, i) => (
              <li key={i} className="text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span>{r.title}</span>
                  <Chip tone={r.priority === "high" ? "error" : r.priority === "medium" ? "warning" : undefined}>{r.priority}</Chip>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">{r.reason}</div>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[11px] text-muted-foreground">Order: due mistakes → due vocabulary → weakest assessed skills → skills awaiting independent retest → new words → weekly full test.</p>
        </Panel>
      </div>
    </Page>
  );
}
