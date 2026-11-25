"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { cn } from "@/lib/utils";

/** Markdown + LaTeX. Raw HTML in markdown is not rendered (react-markdown default). */
export function Markdown({ source, className }: { source: string; className?: string }) {
  return (
    <div className={cn("prose-note text-sm", className)}>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { trust: false, throwOnError: false, strict: "ignore", maxExpand: 500, maxSize: 20 }]]}
        components={{ img: ({ alt }) => <span>{alt}</span> }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
