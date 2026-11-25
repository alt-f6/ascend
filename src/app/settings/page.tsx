"use client";

import { useRef, useState } from "react";
import { Download, Moon, Sun, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { Page, PageHeader, Panel } from "@/components/bits";
import { flush, getDB, mutate, replaceDB, useDB } from "@/lib/store";
import { createBackup, parseBackup, seedDB, DB_SCHEMA_VERSION, type RestoreResult } from "@/lib/db";
import { downloadText } from "@/lib/actions";
import type { Settings } from "@/lib/types";
import { cn } from "@/lib/utils";

function NumberField({ label, value, onChange, min, max, step = 1 }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number }) {
  return (
    <label className="text-xs text-muted-foreground">
      {label}
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, n)));
        }}
        className="mt-1 h-8"
      />
    </label>
  );
}

function ThemeToggle({ value, onChange }: { value: "dark" | "light"; onChange: (v: "dark" | "light") => void }) {
  return (
    <div className="mt-1 flex gap-1 rounded-md border border-border p-0.5">
      {(["dark", "light"] as const).map((t) => (
        <button key={t} onClick={() => onChange(t)} className={cn("flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1 text-xs capitalize", value === t ? "bg-muted text-foreground" : "text-muted-foreground")}>
          {t === "dark" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />} {t}
        </button>
      ))}
    </div>
  );
}

export default function SettingsPage() {
  const db = useDB()!;
  const s = db.settings;
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Extract<RestoreResult, { ok: true }> | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const set = (p: Partial<Settings>) => mutate((d) => ({ ...d, settings: { ...d.settings, ...p } }));

  return (
    <Page>
      <PageHeader title="Settings" description="Profile, goals, appearance, and data management. All data is stored locally in this browser (IndexedDB)." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Exam & official scores">
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 text-xs text-muted-foreground">
              Exam date
              <Input type="date" value={s.examDate} onChange={(e) => e.target.value && set({ examDate: e.target.value })} className="mt-1 h-8" />
            </label>
            <NumberField label="Official Math" value={s.officialScores.math} min={200} max={800} step={10} onChange={(n) => set({ officialScores: { ...s.officialScores, math: n, total: n + s.officialScores.rw } })} />
            <NumberField label="Official Reading & Writing" value={s.officialScores.rw} min={200} max={800} step={10} onChange={(n) => set({ officialScores: { ...s.officialScores, rw: n, total: s.officialScores.math + n } })} />
            <div className="col-span-2 text-xs text-muted-foreground">Official total: <span className="tnum text-foreground">{s.officialScores.total}</span></div>
          </div>
        </Panel>
        <Panel title="Targets">
          <div className="grid grid-cols-3 gap-3">
            <NumberField label="Total" value={s.targets.total} min={400} max={1600} step={10} onChange={(n) => set({ targets: { ...s.targets, total: n } })} />
            <NumberField label="Math" value={s.targets.math} min={200} max={800} step={10} onChange={(n) => set({ targets: { ...s.targets, math: n } })} />
            <NumberField label="R&W" value={s.targets.rw} min={200} max={800} step={10} onChange={(n) => set({ targets: { ...s.targets, rw: n } })} />
          </div>
        </Panel>
        <Panel title="Daily goals">
          <div className="grid grid-cols-3 gap-3">
            <NumberField label="Study minutes" value={s.dailyStudyMinutes} min={0} max={720} onChange={(n) => set({ dailyStudyMinutes: n })} />
            <NumberField label="Questions" value={s.dailyQuestionGoal} min={0} max={500} onChange={(n) => set({ dailyQuestionGoal: n })} />
            <NumberField label="New words" value={s.dailyNewWords} min={0} max={200} onChange={(n) => set({ dailyNewWords: n })} />
          </div>
        </Panel>
        <Panel title="Appearance">
          <div className="grid grid-cols-2 gap-3">
            <div className="text-xs text-muted-foreground">App theme<ThemeToggle value={s.theme} onChange={(v) => set({ theme: v })} /></div>
            <div className="text-xs text-muted-foreground">Test interface<ThemeToggle value={s.practiceTheme} onChange={(v) => set({ practiceTheme: v })} /></div>
          </div>
        </Panel>
        <Panel title="Backup & restore" className="lg:col-span-2">
          <p className="text-xs text-muted-foreground">
            A backup contains everything: settings, sets, questions, sessions, attempts, mistakes, vocabulary and reviews, notes, plans, and exam history (schema v{DB_SCHEMA_VERSION}). Restoring replaces all current data after confirmation; older backups are migrated automatically.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              onClick={async () => {
                await flush();
                downloadText(`ascend-backup-${new Date().toISOString().slice(0, 10)}.json`, createBackup(getDB() ?? db));
              }}
            >
              <Download /> Download full backup
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try {
                  const r = parseBackup(await f.text());
                  if (!r.ok) toast.error(`Restore failed: ${r.error}`);
                  else setPending(r);
                } catch (e) {
                  toast.error(`Restore failed: ${(e as Error).message}`);
                }
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload /> Restore from backup…
            </Button>
            <Button variant="ghost" className="text-error" onClick={() => setResetOpen(true)}>
              Reset all data…
            </Button>
          </div>
        </Panel>
      </div>

      <AlertDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace all data with this backup?</AlertDialogTitle>
            <AlertDialogDescription>
              Current data will be overwritten. Download a backup of the current state first if unsure.
              {pending && (
                <span className="mt-2 block font-mono text-[11px]">
                  {Object.entries(pending.summary).filter(([, n]) => n > 0).map(([k, n]) => `${k}: ${n}`).join(" · ") || "empty backup"}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!pending) return;
                try {
                  await replaceDB(pending.db);
                  toast.success("Backup restored");
                } catch (e) {
                  toast.error(`Restore failed: ${(e as Error).message}`);
                }
                setPending(null);
              }}
            >
              Restore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset all data?</AlertDialogTitle>
            <AlertDialogDescription>
              Deletes every set, attempt, mistake, word, note, and plan, and restores the initial profile. This cannot be undone. A backup is downloaded automatically first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-error text-white hover:bg-error/90"
              onClick={async () => {
                try {
                  await flush();
                  downloadText(`ascend-backup-before-reset-${Date.now()}.json`, createBackup(getDB() ?? db));
                  await replaceDB(seedDB());
                  toast.success("All data reset");
                } catch (e) {
                  toast.error(`Reset failed: ${(e as Error).message}`);
                }
              }}
            >
              Download backup & reset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
