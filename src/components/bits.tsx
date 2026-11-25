"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MasteryState } from "@/lib/mastery";
import { MASTERY_LABELS } from "@/lib/mastery";
import type { Difficulty } from "@/lib/types";

export function Page({ children, className, wide }: { children: React.ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 py-6 md:px-8 md:py-8", wide ? "max-w-[1400px]" : "max-w-6xl", className)}>{children}</div>;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("rounded-lg border border-border bg-card", className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <h2 className="text-[13px] font-medium">{title}</h2>
          {action}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  sub,
  tone,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "brand" | "success" | "warning" | "error";
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3" title={hint}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "tnum mt-1 text-2xl font-semibold tracking-tight",
          tone === "brand" && "text-brand",
          tone === "success" && "text-success",
          tone === "warning" && "text-warning",
          tone === "error" && "text-error",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function Empty({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-6 py-10 text-center", className)}>
      {Icon && (
        <div className="mb-3 rounded-md border border-border bg-elevated p-2">
          <Icon className="size-5 text-muted-foreground" />
        </div>
      )}
      <div className="text-sm font-medium">{title}</div>
      {description && <div className="mt-1 max-w-sm text-xs text-muted-foreground">{description}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const MASTERY_STYLE: Record<MasteryState, string> = {
  not_assessed: "text-muted-foreground border-border",
  weak: "text-error border-error/30 bg-error/10",
  learning: "text-warning border-warning/30 bg-warning/10",
  needs_review: "text-sky-400 border-sky-400/30 bg-sky-400/10",
  mastered: "text-success border-success/30 bg-success/10",
};

export function MasteryBadge({ state }: { state: MasteryState }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded border px-1.5 text-[11px] font-medium whitespace-nowrap", MASTERY_STYLE[state])}>
      {MASTERY_LABELS[state]}
    </span>
  );
}

export function Chip({ children, className, tone, title }: { children: React.ReactNode; className?: string; tone?: "brand" | "success" | "warning" | "error" | "muted"; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded border border-border px-1.5 text-[11px] font-medium whitespace-nowrap text-muted-foreground",
        tone === "brand" && "border-brand/30 bg-brand/10 text-brand",
        tone === "success" && "border-success/30 bg-success/10 text-success",
        tone === "warning" && "border-warning/30 bg-warning/10 text-warning",
        tone === "error" && "border-error/30 bg-error/10 text-error",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function DifficultyChip({ d }: { d: Difficulty }) {
  return <Chip tone={d === "easy" ? "success" : d === "medium" ? "warning" : "error"}>{d[0].toUpperCase() + d.slice(1)}</Chip>;
}

/** Accuracy with explicit sample size; shows "—" for empty samples. */
export function Acc({ correct, n, min = 1 }: { correct: number; n: number; min?: number }) {
  if (n === 0) return <span className="text-muted-foreground">—</span>;
  const low = n < min;
  return (
    <span className="tnum">
      <span className={cn(low && "text-muted-foreground")}>{Math.round((correct / n) * 100)}%</span>
      <span className="ml-1 text-[11px] text-muted-foreground">n={n}</span>
    </span>
  );
}

export function ProgressBar({ value, className, tone = "brand" }: { value: number; className?: string; tone?: "brand" | "success" | "warning" | "error" }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}>
      <div
        className={cn(
          "h-full rounded-full transition-[width]",
          tone === "brand" && "bg-brand",
          tone === "success" && "bg-success",
          tone === "warning" && "bg-warning",
          tone === "error" && "bg-error",
        )}
        style={{ width: `${v * 100}%` }}
      />
    </div>
  );
}

export function TextLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("text-xs text-muted-foreground hover:text-foreground underline-offset-4 hover:underline", className)}>
      {children}
    </Link>
  );
}
