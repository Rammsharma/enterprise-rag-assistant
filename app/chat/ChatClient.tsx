"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { DocItem } from "@/lib/client-types";
import type { Source, StepEvent } from "@/lib/types";
import { MessageView, type UIMessage } from "./Message";
import { readSSE } from "./sse";

interface ConvItem {
  id: string;
  title: string;
  updatedAt: string;
}

const SUGGESTIONS = [
  "Summarize the key findings across these documents",
  "Compare the revenue figures in the tables",
  "What risks are mentioned, and on which pages?",
];

export default function ChatClient() {
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [convs, setConvs] = useState<ConvItem[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  // Filters (document scope)
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [docTypes, setDocTypes] = useState<string[]>([]);
  const [after, setAfter] = useState("");
  const [before, setBefore] = useState("");
  const [docQuery, setDocQuery] = useState("");

  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadConvs = useCallback(async () => {
    const res = await fetch("/api/conversations");
    if (res.ok) setConvs((await res.json()).conversations);
  }, []);

  useEffect(() => {
    fetch("/api/docs")
      .then((r) => (r.ok ? r.json() : { documents: [] }))
      .then((d) => setDocs(d.documents.filter((x: DocItem) => x.status === "ready")));
    loadConvs();
  }, [loadConvs]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const allTypes = useMemo(() => [...new Set(docs.map((d) => d.docType))].sort(), [docs]);
  const visibleDocs = useMemo(
    () => docs.filter((d) => d.title.toLowerCase().includes(docQuery.toLowerCase())),
    [docs, docQuery],
  );

  async function openConversation(id: string) {
    abortRef.current?.abort();
    const res = await fetch(`/api/conversations/${id}`);
    if (!res.ok) return;
    const c = await res.json();
    setConvId(id);
    setSelectedDocs(c.docIds ?? []);
    setMessages(
      c.messages.map((m: UIMessage) => ({ role: m.role, content: m.content, sources: m.sources, steps: m.steps })),
    );
  }

  function newChat() {
    abortRef.current?.abort();
    setConvId(null);
    setMessages([]);
  }

  async function deleteConversation(id: string) {
    if (!confirm("Delete this conversation?")) return;
    await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (id === convId) newChat();
    loadConvs();
  }

  /** Updates the last (AI) message while the answer streams in. */
  function patchLast(fn: (m: UIMessage) => UIMessage) {
    setMessages((prev) => [...prev.slice(0, -1), fn(prev[prev.length - 1])]);
  }

  async function send(question: string) {
    question = question.trim();
    if (!question || busy) return;
    setInput("");
    setBusy(true);
    setMessages((prev) => [
      ...prev,
      { role: "user", content: question },
      { role: "ai", content: "", steps: [], streaming: true },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          question,
          conversationId: convId ?? undefined,
          filters: {
            docIds: selectedDocs.length ? selectedDocs : undefined,
            docTypes: docTypes.length ? docTypes : undefined,
            uploadedAfter: after || undefined,
            uploadedBefore: before || undefined,
          },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Request failed (${res.status})`);
      }

      await readSSE(res, (event, data) => {
        switch (event) {
          case "conversation":
            setConvId((data as { id: string }).id);
            break;
          case "step": {
            const step = data as StepEvent;
            patchLast((m) => {
              const steps = [...(m.steps ?? [])];
              // A finished step replaces its "running" entry; otherwise it's a new step.
              const runningIdx = steps.findLastIndex((s) => s.name === step.name && s.ms === undefined);
              if (step.ms !== undefined && runningIdx >= 0) steps[runningIdx] = step;
              else steps.push(step);
              return { ...m, steps };
            });
            break;
          }
          case "sources":
            patchLast((m) => ({ ...m, sources: data as Source[] }));
            break;
          case "token":
            patchLast((m) => ({ ...m, content: m.content + (data as string) }));
            break;
          case "error":
            patchLast((m) => ({ ...m, error: (data as { message: string }).message }));
            break;
        }
      });
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        patchLast((m) => ({ ...m, error: (err as Error).message }));
      }
    } finally {
      patchLast((m) => ({ ...m, streaming: false }));
      setBusy(false);
      loadConvs();
    }
  }

  const toggle = (list: string[], set: (v: string[]) => void, value: string) =>
    set(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

  const scopeLabel =
    selectedDocs.length === 0 ? `All documents (${docs.length})` : `${selectedDocs.length} selected`;

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 gap-4 px-4 py-4">
      {/* Conversations */}
      <aside className="panel hidden w-60 shrink-0 flex-col overflow-hidden lg:flex">
        <div className="p-3">
          <button
            onClick={newChat}
            className="w-full rounded-lg bg-sky-500 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400"
          >
            + New chat
          </button>
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {convs.length === 0 && <p className="px-2 text-xs text-slate-500">No conversations yet</p>}
          {convs.map((c) => (
            <div
              key={c.id}
              onClick={() => openConversation(c.id)}
              className={`group flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm ${
                c.id === convId ? "bg-slate-800 text-white" : "text-slate-400 hover:bg-slate-800/60"
              }`}
            >
              <span className="flex-1 truncate">{c.title}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteConversation(c.id);
                }}
                className="text-xs text-slate-600 opacity-0 hover:text-rose-400 group-hover:opacity-100"
                title="Delete"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Chat */}
      <section className="panel flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-6 sm:px-8">
          {messages.length === 0 ? (
            <div className="mx-auto mt-16 max-w-lg text-center">
              <h1 className="text-2xl font-semibold text-white">What do you want to know?</h1>
              <p className="mt-2 text-sm text-slate-400">
                Searching <span className="text-slate-200">{scopeLabel}</span>. Every answer cites its sources.
              </p>
              {docs.length === 0 ? (
                <Link href="/upload" className="mt-6 inline-block rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950">
                  Upload your first PDF
                </Link>
              ) : (
                <div className="mt-6 grid gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      className="rounded-lg border border-slate-800 px-4 py-2.5 text-left text-sm text-slate-300 hover:border-sky-500/50 hover:bg-slate-800/40"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            messages.map((m, i) => <MessageView key={i} msg={m} />)
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          className="border-t border-slate-800 p-3"
        >
          <div className="flex items-end gap-2 rounded-xl border border-slate-700 bg-slate-900/80 p-2 focus-within:border-sky-500">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={1}
              placeholder={`Ask about ${scopeLabel.toLowerCase()}…`}
              className="max-h-40 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-slate-100 outline-none placeholder:text-slate-500"
            />
            {busy ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-300"
              >
                Stop
              </button>
            ) : (
              <button
                disabled={!input.trim()}
                className="rounded-lg bg-sky-500 px-4 py-1.5 text-sm font-medium text-slate-950 disabled:opacity-40"
              >
                Send
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Scope & filters */}
      <aside className="panel hidden w-72 shrink-0 flex-col overflow-hidden xl:flex">
        <div className="border-b border-slate-800 p-3">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Search scope</p>
          <p className="mt-1 text-sm text-slate-200">{scopeLabel}</p>
        </div>

        <div className="space-y-4 border-b border-slate-800 p-3 text-xs">
          {allTypes.length > 0 && (
            <div>
              <p className="mb-1.5 text-slate-400">Type</p>
              <div className="flex flex-wrap gap-1.5">
                {allTypes.map((t) => (
                  <button
                    key={t}
                    onClick={() => toggle(docTypes, setDocTypes, t)}
                    className={`rounded-full px-2.5 py-1 ${
                      docTypes.includes(t) ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label>
              <span className="text-slate-400">Uploaded after</span>
              <input type="date" value={after} onChange={(e) => setAfter(e.target.value)} className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200" />
            </label>
            <label>
              <span className="text-slate-400">Before</span>
              <input type="date" value={before} onChange={(e) => setBefore(e.target.value)} className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200" />
            </label>
          </div>
        </div>

        <div className="flex items-center gap-2 p-3 pb-2">
          <input
            value={docQuery}
            onChange={(e) => setDocQuery(e.target.value)}
            placeholder="Find a document…"
            className="flex-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500"
          />
          {selectedDocs.length > 0 && (
            <button onClick={() => setSelectedDocs([])} className="text-xs text-sky-400 hover:underline">
              Clear
            </button>
          )}
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {visibleDocs.map((d) => (
            <label key={d.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-slate-800/60">
              <input
                type="checkbox"
                checked={selectedDocs.includes(d.id)}
                onChange={() => toggle(selectedDocs, setSelectedDocs, d.id)}
                className="mt-0.5"
              />
              <span className="min-w-0">
                <span className="block truncate text-slate-200">{d.title}</span>
                <span className="text-slate-500">
                  {d.docType} · {d.pageCount}p{d.shared ? " · shared" : ""}
                </span>
              </span>
            </label>
          ))}
        </div>
      </aside>
    </div>
  );
}
