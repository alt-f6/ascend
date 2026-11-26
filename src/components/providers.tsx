"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { discardUnsaved, flush, getRecoveryDownload, initStore, mutate, useDB, useLoadError, useSavedActiveRun, useSaveError } from "@/lib/store";
import { findActiveRun, nextBreakDeadline, reconcileTimers } from "@/lib/exam-run";
import { downloadText } from "@/lib/actions";
import { AppShell } from "./app-shell";
import { ExamGate, isGated } from "./exam-gate";

function isPracticeRoute(path: string) {
  return /^\/practice\/[^/]+$/.test(path) || /^\/tests\/run\/[^/]+$/.test(path);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const db = useDB();
  const error = useLoadError();
  const saveError = useSaveError();
  const savedRun = useSavedActiveRun();
  const pathname = usePathname();

  useEffect(() => {
    void initStore();
  }, []);

  const activeRun = (db && findActiveRun(db)) || savedRun;
  const gated = isGated(activeRun, pathname);
  const practice = isPracticeRoute(pathname);
  const theme = db ? (practice ? db.settings.practiceTheme : db.settings.theme) : "dark";
  const nextDeadline = Math.min(db ? nextBreakDeadline(db) : Infinity, Object.values(db?.sessions ?? {}).reduce((next, s) =>
    s.status === "in_progress" && s.deadlineAt !== null && pathname !== `/practice/${s.id}` && pathname !== `/tests/run/${s.examRunId}`
      ? Math.min(next, s.deadlineAt) : next, Infinity));

  useEffect(() => {
    if (!Number.isFinite(nextDeadline)) return;
    const timer = setTimeout(() => mutate(reconcileTimers), Math.max(0, Math.ceil(nextDeadline - Date.now())));
    return () => clearTimeout(timer);
  }, [nextDeadline]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.style.colorScheme = theme;
  }, [theme]);

  return (
    <TooltipProvider delayDuration={300}>
      {error ? (
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="max-w-md rounded-lg border border-border bg-card p-6">
            <h1 className="text-base font-semibold">Local data could not be loaded</h1>
            <p className="mt-2 text-sm text-muted-foreground">{error}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Your data has not been modified. Check that IndexedDB is available (private browsing may block it) and reload.
            </p>
          </div>
        </div>
      ) : !db ? (
        <div className="flex min-h-screen items-center justify-center">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="size-2 animate-pulse rounded-full bg-brand" /> Loading Ascend…
          </div>
        </div>
      ) : gated ? (
        <ExamGate run={activeRun!} />
      ) : practice ? (
        children
      ) : (
        <AppShell>{children}</AppShell>
      )}
      {saveError && (
        <div role="alert" className="fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-center gap-2 border-b border-error bg-background p-2 text-sm">
          <span>Changes are unsaved. {saveError}</span>
          <Button size="sm" variant="outline" onClick={() => void flush()}>Retry save</Button>
          <Button size="sm" variant="outline" onClick={() => {
            void getRecoveryDownload()
              .then(({ name, text }) => downloadText(name, text))
              .catch((e: Error) => toast.error(e.message));
          }}>{activeRun ? "Download unsaved answers" : "Download unsaved backup"}</Button>
          <Button size="sm" variant="outline" onClick={() => void discardUnsaved()} title="Discard this tab's unsaved changes and continue from the saved state">
            Reload saved state
          </Button>
        </div>
      )}
      <Toaster theme={theme} position="bottom-right" />
    </TooltipProvider>
  );
}
