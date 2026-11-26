"use client";

import { CartesianGrid, Legend, Line, ComposedChart, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import { parseNumeric, satResponseLength } from "@/lib/grading";
import type { Question, QuestionGraph, QuestionTable } from "@/lib/types";
import { Input } from "@/components/ui/input";
import { MathText } from "./math-text";

export function QTable({ table }: { table: QuestionTable }) {
  return (
    <figure className="my-3 overflow-x-auto">
      {table.caption && <figcaption className="mb-1.5 text-center text-sm font-medium"><MathText text={table.caption} /></figcaption>}
      <table className="mx-auto border-collapse text-sm">
        <thead>
          <tr>
            {table.headers.map((h, i) => (
              <th key={i} className="border border-border bg-muted px-3 py-1.5 font-medium">
                <MathText text={h} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className="tnum border border-border px-3 py-1.5 text-center">
                  <MathText text={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

const SERIES_COLORS = ["var(--chart-1)", "var(--chart-4)", "var(--chart-2)", "var(--chart-5)", "var(--chart-3)"];

export function QGraph({ graph }: { graph: QuestionGraph }) {
  const allPoints = graph.series.flatMap((s) => s.points);
  const xs = allPoints.map((p) => p[0]);
  const ys = allPoints.map((p) => p[1]);
  const pad = (a: number, b: number) => {
    const d = (b - a) * 0.08 || 1;
    return [Math.floor(a - d), Math.ceil(b + d)] as [number, number];
  };
  return (
    <figure className="my-3">
      {graph.title && <figcaption className="mb-1 text-center text-sm font-medium">{graph.title}</figcaption>}
      <div className="h-64 w-full">
        <ResponsiveContainer>
          <ComposedChart margin={{ top: 8, right: 16, bottom: 20, left: 4 }}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="x"
              domain={pad(Math.min(...xs), Math.max(...xs))}
              stroke="var(--muted-foreground)"
              fontSize={11}
              label={graph.xLabel ? { value: graph.xLabel, position: "insideBottom", offset: -12, fontSize: 11, fill: "var(--muted-foreground)" } : undefined}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={pad(Math.min(...ys), Math.max(...ys))}
              stroke="var(--muted-foreground)"
              fontSize={11}
              label={graph.yLabel ? { value: graph.yLabel, angle: -90, position: "insideLeft", fontSize: 11, fill: "var(--muted-foreground)" } : undefined}
            />
            <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", fontSize: 12 }} />
            {graph.series.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
            {graph.series.map((s, i) => {
              const data = s.points.map(([x, y]) => ({ x, y }));
              const color = SERIES_COLORS[i % SERIES_COLORS.length];
              return graph.kind === "line" || (graph.kind === "scatter" && i > 0 && s.points.length === 2) ? (
                <Line key={i} data={data} dataKey="y" name={s.name} stroke={color} strokeWidth={2} dot={graph.kind === "line" ? { r: 2 } : false} isAnimationActive={false} />
              ) : (
                <Scatter key={i} data={data} dataKey="y" name={s.name} fill={color} isAnimationActive={false} />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/** Passage side (stimulus). Returns null if the question has no stimulus. */
export function Stimulus({ q, className }: { q: Question; className?: string }) {
  const has = q.passage || q.secondaryPassage || q.table || q.graph;
  if (!has) return null;
  return (
    <div className={cn("space-y-4", className)}>
      {q.passage && <MathText block text={q.passage} className={q.section === "rw" ? "passage" : "text-[15px] leading-relaxed"} />}
      {q.secondaryPassage && (
        <div className="border-t border-border pt-4">
          <MathText block text={q.secondaryPassage} className={q.section === "rw" ? "passage" : "text-[15px] leading-relaxed"} />
        </div>
      )}
      {q.table && <QTable table={q.table} />}
      {q.graph && <QGraph graph={q.graph} />}
    </div>
  );
}

export type OptionState = "default" | "selected" | "eliminated" | "correct" | "wrong" | "key";

export function OptionRow({
  id,
  text,
  state,
  onSelect,
  onEliminate,
  eliminateMode,
  disabled,
}: {
  id: string;
  text: string;
  state: OptionState;
  onSelect?: () => void;
  onEliminate?: () => void;
  eliminateMode?: boolean;
  disabled?: boolean;
}) {
  const eliminated = state === "eliminated";
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        aria-pressed={state === "selected"}
        className={cn(
          "group flex min-h-12 flex-1 items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-[15px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
          state === "default" && "border-border hover:border-foreground/30 hover:bg-muted/40",
          state === "selected" && "border-brand bg-brand/10 ring-1 ring-brand",
          eliminated && "border-border opacity-50",
          state === "correct" && "border-success bg-success/10 ring-1 ring-success",
          state === "wrong" && "border-error bg-error/10 ring-1 ring-error",
          state === "key" && "border-success/60 border-dashed",
        )}
      >
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold",
            state === "selected" ? "border-brand bg-brand text-white" : "border-foreground/40",
            state === "correct" && "border-success bg-success text-white",
            state === "wrong" && "border-error bg-error text-white",
          )}
        >
          {id}
        </span>
        <span className={cn("min-w-0 flex-1", eliminated && "line-through decoration-foreground/60")}>
          <MathText text={text} />
        </span>
      </button>
      {onEliminate && eliminateMode && (
        <button
          type="button"
          onClick={onEliminate}
          aria-label={eliminated ? `Undo eliminate ${id}` : `Eliminate ${id}`}
          className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold text-muted-foreground hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {eliminated ? "↺" : <span className="line-through">{id}</span>}
        </button>
      )}
    </div>
  );
}

/** Student-produced response entry with a live, non-grading preview of how the answer is read. */
export function SprInput({ value, onChange, gradingTolerance, disabled }: { value: string; onChange: (v: string) => void; gradingTolerance?: number; disabled?: boolean }) {
  const parsed = value ? parseNumeric(value) : null;
  const tooLong = parsed && gradingTolerance === undefined && parsed.raw.length > satResponseLength(parsed.raw);
  return (
    <div className="max-w-xs">
      <label htmlFor="spr" className="text-xs text-muted-foreground">
        Your answer
      </label>
      <Input
        id="spr"
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 h-11 text-lg tnum"
        placeholder="e.g. 5/3, -0.5"
      />
      <div className="mt-1.5 min-h-5 text-xs text-muted-foreground">
        {value ? (
          tooLong ? (
            <span className="text-warning">Use at most {satResponseLength(parsed.raw)} characters for this SAT response.</span>
          ) : parsed ? (
            <span>
              Answer preview: <MathText text={parsed.den === 1 || parsed.decimals !== null ? `$${value.replace("−", "-")}$` : `$\\frac{${parsed.num < 0 ? "-" : ""}${Math.abs(parsed.num)}}{${parsed.den}}$`} />
            </span>
          ) : (
            <span className="text-warning">Not a valid entry. Use integers, decimals, or fractions like 5/3.</span>
          )
        ) : (
          "Fractions, decimals and negatives are accepted. Mixed numbers are not."
        )}
      </div>
    </div>
  );
}
