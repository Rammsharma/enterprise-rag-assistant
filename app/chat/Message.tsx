"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Source, StepEvent } from "@/lib/types";

export interface UIMessage {
  role: "user" | "ai";
  content: string;
  sources?: Source[];
  steps?: StepEvent[];
  streaming?: boolean;
  error?: string;
}

function viewerHref(s: Source) {
  return `/viewer/${s.docId}?page=${s.page}&chunk=${s.chunkId}`;
}

/** Turns "[2]" in the answer into a Markdown link the renderer below makes clickable. */
function linkCitations(text: string) {
  return text.replace(/\[(\d{1,2})\]/g, (_m, n) => `[\\[${n}\\]](#cite-${n})`);
}

export function MessageView({ msg }: { msg: UIMessage }) {
  if (msg.role === "user") {
    return (
      <div className="ml-auto max-w-2xl rounded-2xl rounded-br-sm bg-sky-500/15 px-4 py-2.5 text-sm text-slate-100 ring-1 ring-sky-400/20">
        {msg.content}
      </div>
    );
  }

  const byNumber = new Map((msg.sources ?? []).map((s) => [s.n, s]));

  return (
    <div className="max-w-3xl space-y-3">
      {msg.steps && msg.steps.length > 0 && <Steps steps={msg.steps} live={!!msg.streaming} />}

      {(msg.content || msg.streaming) && (
        <div className={`answer text-sm text-slate-200 ${msg.streaming ? "streaming-cursor" : ""}`}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, children }) => {
                const n = href?.startsWith("#cite-") ? Number(href.slice(6)) : NaN;
                const src = byNumber.get(n);
                if (src) {
                  return (
                    <a
                      href={viewerHref(src)}
                      target="_blank"
                      title={`${src.title} — page ${src.page}`}
                      className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-sky-400/15 px-1 align-text-top text-[11px] font-semibold text-sky-300 no-underline hover:bg-sky-400/30"
                    >
                      {n}
                    </a>
                  );
                }
                return (
                  <a href={href} target="_blank" rel="noreferrer" className="text-sky-400 underline">
                    {children}
                  </a>
                );
              },
            }}
          >
            {linkCitations(msg.content)}
          </ReactMarkdown>
        </div>
      )}

      {msg.error && <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{msg.error}</p>}

      {msg.sources && msg.sources.length > 0 && !msg.streaming && <Sources sources={msg.sources} />}
    </div>
  );
}

function Steps({ steps, live }: { steps: StepEvent[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const total = steps.reduce((s, x) => s + (x.ms ?? 0), 0);
  const show = live || open;
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50 text-xs">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-slate-400 hover:text-slate-200"
      >
        <span className={`h-1.5 w-1.5 rounded-full ${live ? "animate-pulse bg-sky-400" : "bg-emerald-400"}`} />
        {live ? "Working…" : `Agent trace · ${steps.length} steps · ${(total / 1000).toFixed(1)}s`}
        <span className="ml-auto">{show ? "▾" : "▸"}</span>
      </button>
      {show && (
        <ol className="space-y-1 border-t border-slate-800 px-3 py-2">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className={s.ms === undefined ? "animate-spin text-sky-400" : "text-emerald-400"}>
                {s.ms === undefined ? "◌" : "✓"}
              </span>
              <span className="text-slate-300">{s.label}</span>
              {s.detail && <span className="truncate text-slate-500">— {s.detail}</span>}
              {s.ms !== undefined && <span className="ml-auto shrink-0 font-mono text-slate-500">{s.ms} ms</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Sources({ sources }: { sources: Source[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {sources.map((s) => (
        <a
          key={s.chunkId}
          href={viewerHref(s)}
          target="_blank"
          className="group rounded-xl border border-slate-800 bg-slate-900/40 p-3 transition hover:border-sky-500/50"
        >
          <div className="flex items-center gap-2 text-xs">
            <span className="grid h-5 w-5 place-items-center rounded bg-sky-400/15 font-semibold text-sky-300">{s.n}</span>
            <span className="truncate font-medium text-slate-200">{s.title}</span>
            <span className="ml-auto shrink-0 text-slate-500">
              p.{s.page}
              {s.kind !== "text" ? ` · ${s.kind}` : ""}
            </span>
          </div>
          <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-400 group-hover:text-slate-300">
            {s.snippet}
          </p>
        </a>
      ))}
    </div>
  );
}
