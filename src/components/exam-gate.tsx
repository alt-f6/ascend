"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { abandonExamRun } from "@/lib/exam-run";
import { SCOPE_LABELS } from "@/lib/exam";
import { flush, mutate } from "@/lib/store";
import type { ExamRun } from "@/lib/types";

let enteringRunId: string | null = null;

/**
 * Called by the tab that starts a run, just before it navigates to the player. Router
 * navigation is a transition while store updates render synchronously, so without this the
 * gate would flash on the Practice Tests page for a frame.
 */
export function markEnteringRun(runId: string | null) {
  enteringRunId = runId;
}

export function isGated(run: { id: string } | undefined, pathname: string): boolean {
  if (!run || pathname === `/tests/run/${run.id}`) return false;
  return !(pathname === "/tests" && enteringRunId === run.id);
}

/**
 * Shown on every page while an adaptive test is in progress. Submitted modules are graded at
 * submission, so analytics, mistakes and history would otherwise reveal module 1 performance
 * (and therefore the route) during the test or the break.
 */
export function ExamGate({ run }: { run: ExamRun }) {
  const router = useRouter();
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-md rounded-lg border border-border bg-card p-6">
        <div className="mb-3 flex size-9 items-center justify-center rounded-md border border-border bg-elevated">
          <Lock className="size-4 text-muted-foreground" />
        </div>
        <h1 className="text-base font-semibold">Practice test in progress</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {run.title} · {SCOPE_LABELS[run.scope]} · {run.mode === "strict" ? "strict timing" : "untimed practice"}. Other pages stay locked until you finish so your results remain sealed.
          {run.mode === "strict" && " The module timer keeps running while you are away."}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button asChild className="bg-brand text-white hover:bg-brand-hover">
            <Link href={`/tests/run/${run.id}`}>Return to test</Link>
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline">Abandon test</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Abandon this practice test?</AlertDialogTitle>
                <AlertDialogDescription>
                  The current module is submitted and every answer is kept, but no score is estimated. This cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep testing</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    // Navigate in the same tick: once the run completes this gate unmounts.
                    mutate((d) => abandonExamRun(d, run.id));
                    router.push(`/tests/results/${run.id}`);
                    void flush();
                  }}
                >
                  Abandon
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </div>
  );
}
