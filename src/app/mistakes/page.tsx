"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FileWarning, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Chip, Empty, Page, PageHeader, Stat } from "@/components/bits";
import { QuestionReview } from "@/components/question-review";
import { mutate, useDB } from "@/lib/store";
import { setMistakeStatus } from "@/lib/session";
import { startCustomSession } from "@/lib/actions";
import { formatDate } from "@/lib/ids";
import { mistakeCounts } from "@/lib/analytics";
import { ERROR_LABELS, ERROR_TYPES, MISTAKE_STATUS_LABELS, type MistakeStatus } from "@/lib/types";
import { DOMAINS, SKILLS } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

const ALL = "__all";

export default function MistakeJournal() {
  const db = useDB()!;
  const router = useRouter();
  const [status, setStatus] = useState<string>("open");
  const [errType, setErrType] = useState<string>(ALL);
  const [domain, setDomain] = useState<string>(ALL);
  const [skill, setSkill] = useState<string>(ALL);
  const [q, setQ] = useState("");
  const counts = mistakeCounts(db);
  const [now] = useState(() => Date.now());

  const list = useMemo(
    () =>
      Object.values(db.mistakes)
        .filter((m) => {
          const qq = db.questions[m.questionId];
          if (!qq) return false;
          if (status === "open" && m.status === "resolved") return false;
          if (status === "due" && (m.status === "resolved" || new Date(m.nextReviewAt).getTime() > now)) return false;
          if (status !== ALL && status !== "open" && status !== "due" && m.status !== status) return false;
          if (errType !== ALL && (m.errorType ?? "unclassified") !== errType) return false;
          if (domain !== ALL && qq.domainId !== domain) return false;
          if (skill !== ALL && qq.skillId !== skill) return false;
          if (q && !`${qq.prompt} ${qq.passage ?? ""} ${m.notes} ${m.rootCause}`.toLowerCase().includes(q.toLowerCase())) return false;
          return true;
        })
        .sort((a, b) => a.nextReviewAt.localeCompare(b.nextReviewAt)),
    [db, status, errType, domain, skill, q, now],
  );

  const retest = (ids: string[]) => {
    const id = startCustomSession({ title: "Mistake retest", questionIds: ids.slice(0, 20), mode: "timed", kind: "mistakes", timeLimitMinutes: null });
    if (id) router.push(`/practice/${id}`);
  };

  const openIds = list.filter((m) => m.status !== "resolved").map((m) => m.questionId);

  return (
    <Page wide>
      <PageHeader
        title="Mistake Journal"
        description="Incorrect and skipped questions are added automatically. A mistake resolves only after a correct, non-guessed retest — reading the explanation is not enough."
        actions={
          <Button size="sm" disabled={!openIds.length} onClick={() => retest(openIds)}>
            <Play /> Retest {Math.min(openIds.length, 20)} shown
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Open" value={counts.open} />
        <Stat label="Due for review" value={counts.due} tone={counts.due ? "warning" : undefined} />
        <Stat label="Resolved" value={counts.resolved} tone="success" />
        <Stat label="Resolution rate" value={counts.total ? `${Math.round((counts.resolved / counts.total) * 100)}%` : "—"} sub={`n=${counts.total}`} />
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="flex items-center gap-0.5 rounded-md border border-border p-0.5 text-xs">
          {[
            ["open", "Open"],
            ["due", "Due"],
            ["unreviewed", "Unreviewed"],
            ["learning", "Learning"],
            ["ready", "Ready"],
            ["resolved", "Resolved"],
            [ALL, "All"],
          ].map(([v, l]) => (
            <button key={v} onClick={() => setStatus(v)} className={cn("rounded px-2 py-1", status === v ? "bg-muted text-foreground" : "text-muted-foreground")}>
              {l}
            </button>
          ))}
        </div>
        <Select value={errType} onValueChange={setErrType}>
          <SelectTrigger size="sm" className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All error types</SelectItem>
            <SelectItem value="unclassified">Unclassified</SelectItem>
            {ERROR_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{ERROR_LABELS[t]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={domain} onValueChange={(v) => { setDomain(v); setSkill(ALL); }}>
          <SelectTrigger size="sm" className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All domains</SelectItem>
            {DOMAINS.map((d) => (
              <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={skill} onValueChange={setSkill}>
          <SelectTrigger size="sm" className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All skills</SelectItem>
            {SKILLS.filter((s) => domain === ALL || s.domainId === domain).map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 w-48 text-xs" />
      </div>

      {Object.keys(db.mistakes).length === 0 ? (
        <Empty icon={FileWarning} title="No mistakes recorded" description="Incorrect and skipped questions from submitted sessions will appear here for analysis and retesting." />
      ) : list.length === 0 ? (
        <Empty title="Nothing matches these filters" />
      ) : (
        <div className="space-y-3">
          {list.map((m) => {
            const qq = db.questions[m.questionId]!;
            const lastAttemptId = m.attemptIds[m.attemptIds.length - 1];
            const firstAttempt = db.attempts[m.attemptIds[0]];
            const sess = firstAttempt ? db.sessions[firstAttempt.sessionId] : undefined;
            const due = m.status !== "resolved" && new Date(m.nextReviewAt).getTime() <= now;
            return (
              <div key={m.id} className="rounded-lg border border-border">
                <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-4 py-2 text-xs">
                  <Chip tone={m.status === "resolved" ? "success" : m.status === "ready" ? "brand" : m.status === "learning" ? "warning" : undefined}>{MISTAKE_STATUS_LABELS[m.status]}</Chip>
                  <Chip>{m.reason}</Chip>
                  {qq.sourceType === "sample" && <Chip>Demo · excluded from stats</Chip>}
                  {m.errorType ? <Chip tone="error">{ERROR_LABELS[m.errorType]}</Chip> : <Chip>Unclassified</Chip>}
                  {due && <Chip tone="warning">Due</Chip>}
                  <span className="text-muted-foreground">
                    {m.attemptIds.length} attempt(s) · {m.retests.filter((r) => r.correct).length}/{m.retests.length} retests passed
                    {m.status !== "resolved" && ` · next review ${formatDate(m.nextReviewAt)}`}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    {m.status !== "resolved" &&
                      (["unreviewed", "learning", "ready"] as const).map((s) => (
                        <button
                          key={s}
                          onClick={() => mutate((d) => setMistakeStatus(d, m.id, s))}
                          className={cn("rounded border px-1.5 py-0.5", m.status === s ? "border-brand text-brand" : "border-border text-muted-foreground hover:text-foreground")}
                        >
                          {MISTAKE_STATUS_LABELS[s as MistakeStatus]}
                        </button>
                      ))}
                    <Button size="xs" variant="outline" onClick={() => retest([m.questionId])}>
                      Retest
                    </Button>
                  </div>
                </div>
                <QuestionReview db={db} q={qq} a={db.attempts[lastAttemptId]} r={sess?.responses[m.questionId]} index={0} />
                {m.attemptIds.length > 1 && (
                  <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                    History:{" "}
                    {m.attemptIds.map((aid) => {
                      const a = db.attempts[aid];
                      return a ? (
                        <span key={aid} className="mr-2">
                          {formatDate(a.createdAt)} {a.answer ?? "—"} {a.correct ? "✓" : a.correct === false ? "✗" : "?"}
                          {a.confidence === "guessed" ? " (guess)" : ""}
                        </span>
                      ) : null;
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Page>
  );
}
