"use client";

import katex from "katex";
import { Fragment, memo, useMemo } from "react";
import { cn } from "@/lib/utils";

/**
 * Safe renderer for imported text with inline ($...$) and display ($$...$$) math.
 * Plain text is rendered as React text nodes (escaped). Math is rendered by
 * KaTeX with trust disabled, which never executes code or emits raw HTML from input.
 * Minimal inline formatting: **bold**, __underline__, *italic*.
 */

type Token = { kind: "text"; value: string } | { kind: "math"; value: string; display: boolean };

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let buf = "";
  while (i < src.length) {
    if (src[i] === "\\" && src[i + 1] === "$") {
      buf += "$";
      i += 2;
      continue;
    }
    if (src[i] === "$") {
      const display = src[i + 1] === "$";
      const open = display ? 2 : 1;
      const close = src.indexOf(display ? "$$" : "$", i + open);
      if (close > i + open - 1 && close !== -1) {
        if (buf) out.push({ kind: "text", value: buf });
        buf = "";
        out.push({ kind: "math", value: src.slice(i + open, close), display });
        i = close + open;
        continue;
      }
    }
    buf += src[i];
    i++;
  }
  if (buf) out.push({ kind: "text", value: buf });
  return out;
}

function renderMath(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: "ignore", maxExpand: 500, maxSize: 20 });
  } catch {
    return "";
  }
}

const FMT_RE = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*)/g;

function formatText(text: string, keyBase: string) {
  const parts = text.split(FMT_RE);
  return parts.map((p, i) => {
    const k = `${keyBase}-${i}`;
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={k}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("__") && p.endsWith("__") && p.length > 4) return <u key={k}>{p.slice(2, -2)}</u>;
    if (p.startsWith("*") && p.endsWith("*") && p.length > 2) return <em key={k}>{p.slice(1, -1)}</em>;
    return <Fragment key={k}>{p}</Fragment>;
  });
}

function Inline({ src }: { src: string }) {
  const tokens = useMemo(() => tokenize(src), [src]);
  return (
    <>
      {tokens.map((t, i) =>
        t.kind === "text" ? (
          <Fragment key={i}>{formatText(t.value, String(i))}</Fragment>
        ) : (
          <span
            key={i}
            className={t.display ? "block" : undefined}
            // KaTeX output with trust:false is safe HTML generated from TeX, not user HTML.
            dangerouslySetInnerHTML={{ __html: renderMath(t.value, t.display) }}
          />
        ),
      )}
    </>
  );
}

export const MathText = memo(function MathText({
  text,
  className,
  block = false,
}: {
  text: string | undefined;
  className?: string;
  block?: boolean;
}) {
  if (!text) return null;
  if (!block) {
    return (
      <span className={className}>
        <Inline src={text} />
      </span>
    );
  }
  const paras = text.split(/\n{2,}/);
  return (
    <div className={cn("space-y-3", className)}>
      {paras.map((p, i) => (
        <p key={i} className="whitespace-pre-wrap">
          <Inline src={p} />
        </p>
      ))}
    </div>
  );
});
