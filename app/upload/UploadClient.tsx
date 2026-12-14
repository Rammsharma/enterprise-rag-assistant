"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatBytes, type DocItem } from "@/lib/client-types";
import { MAX_PDF_BYTES, MAX_PDF_MB } from "@/lib/constants";

interface Job {
  name: string;
  stage: string;
  message: string;
  current?: number;
  total?: number;
  error?: string;
}

const STAGES = ["store", "parse", "visuals", "embed", "save", "done"];

export default function UploadClient() {
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [docType, setDocType] = useState("general");
  const [visuals, setVisuals] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadDocs = useCallback(async () => {
    const res = await fetch("/api/docs");
    if (res.ok) setDocs((await res.json()).documents);
  }, []);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  function updateJob(i: number, patch: Partial<Job>) {
    setJobs((prev) => prev.map((j, idx) => (idx === i ? { ...j, ...patch } : j)));
  }

  /** Uploads one file and reads the server's progress stream (one JSON object per line). */
  async function uploadOne(file: File, i: number) {
    const form = new FormData();
    form.append("file", file);
    form.append("docType", docType);
    form.append("visuals", String(visuals));

    const res = await fetch("/api/upload", { method: "POST", body: form });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: "Upload failed" }));
      updateJob(i, { stage: "error", message: err.error, error: err.error });
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const p = JSON.parse(line);
        updateJob(i, { stage: p.stage, message: p.message, current: p.current, total: p.total, error: p.stage === "error" ? p.message : undefined });
      }
    }
  }

  async function handleFiles(list: FileList | File[]) {
    const files = [...list].filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    if (files.length === 0 || busy) return;
    setBusy(true);
    const start = jobs.length;
    setJobs((prev) => [...prev, ...files.map((f) => ({ name: f.name, stage: "queued", message: "Waiting" }))]);
    // One at a time: the local embedding model uses the CPU, so parallel uploads would only queue up.
    for (const [k, file] of files.entries()) {
      // Checked here too: on Vercel a too-large body is rejected before the API can explain why.
      if (file.size > MAX_PDF_BYTES) {
        const message = `Larger than ${MAX_PDF_MB} MB`;
        updateJob(start + k, { stage: "error", message, error: message });
        continue;
      }
      try {
        await uploadOne(file, start + k);
      } catch {
        updateJob(start + k, { stage: "error", message: "Network error", error: "Network error" });
      }
      await loadDocs();
    }
    setBusy(false);
  }

  async function remove(doc: DocItem) {
    if (!confirm(`Delete "${doc.title}" and all its chunks?`)) return;
    const res = await fetch(`/api/docs?id=${doc.id}`, { method: "DELETE" });
    if (res.ok) setDocs((d) => d.filter((x) => x.id !== doc.id));
  }

  const mine = docs.filter((d) => !d.shared);
  const shared = docs.filter((d) => d.shared);

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-white">Documents</h1>
      <p className="mt-1 text-sm text-slate-400">
        Upload PDFs (up to {MAX_PDF_MB} MB each). Each one is split into chunks, embedded locally, and indexed for hybrid search.
      </p>

      <div className="mt-6 grid gap-4 md:grid-cols-[1fr_260px]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className={`panel grid cursor-pointer place-items-center border-dashed p-10 text-center transition ${
            dragging ? "border-sky-400 bg-sky-400/5" : "hover:border-slate-500"
          }`}
        >
          <div>
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-sky-400/10 text-2xl">⇪</div>
            <p className="mt-3 font-medium text-slate-100">{busy ? "Processing…" : "Drop PDFs here or click to choose"}</p>
            <p className="mt-1 text-xs text-slate-500">Several files at once is fine</p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            hidden
            onChange={(e) => e.target.files && handleFiles(e.target.files)}
          />
        </div>

        <div className="panel space-y-4 p-4 text-sm">
          <label className="block">
            <span className="text-slate-400">Document type</span>
            <input
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              placeholder="e.g. report, policy, 10-k"
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-sky-400"
            />
            <span className="mt-1 block text-xs text-slate-500">Used by the chat filters.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={visuals} onChange={(e) => setVisuals(e.target.checked)} className="mt-1" />
            <span>
              <span className="text-slate-200">Read tables & charts</span>
              <span className="block text-xs text-slate-500">Gemini vision turns them into searchable text (uses 1 free request).</span>
            </span>
          </label>
        </div>
      </div>

      {jobs.length > 0 && (
        <section className="mt-6 space-y-2">
          {jobs.map((j, i) => (
            <JobRow key={i} job={j} />
          ))}
        </section>
      )}

      <DocTable title="Your uploads" docs={mine} onDelete={remove} empty="Nothing uploaded yet." />
      {shared.length > 0 && <DocTable title="Shared library" docs={shared} empty="" />}
    </main>
  );
}

function JobRow({ job }: { job: Job }) {
  const stageIndex = STAGES.indexOf(job.stage);
  let pct = stageIndex < 0 ? 0 : (stageIndex / (STAGES.length - 1)) * 100;
  if (job.stage === "embed" && job.total) {
    const base = (STAGES.indexOf("embed") / (STAGES.length - 1)) * 100;
    const next = (STAGES.indexOf("save") / (STAGES.length - 1)) * 100;
    pct = base + ((job.current ?? 0) / job.total) * (next - base);
  }
  const color = job.error ? "bg-rose-500" : job.stage === "done" ? "bg-emerald-400" : "bg-sky-400";
  return (
    <div className="panel p-3">
      <div className="flex items-center justify-between gap-4 text-sm">
        <span className="truncate text-slate-200">{job.name}</span>
        <span className={`shrink-0 text-xs ${job.error ? "text-rose-300" : "text-slate-400"}`}>
          {job.message}
          {job.stage === "embed" && job.total ? ` ${job.current}/${job.total}` : ""}
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div className={`h-full ${color} transition-all duration-500`} style={{ width: `${job.error ? 100 : pct}%` }} />
      </div>
    </div>
  );
}

function DocTable({
  title,
  docs,
  onDelete,
  empty,
}: {
  title: string;
  docs: DocItem[];
  onDelete?: (d: DocItem) => void;
  empty: string;
}) {
  return (
    <section className="mt-8">
      <h2 className="mb-2 text-sm font-medium uppercase tracking-wide text-slate-400">
        {title} <span className="text-slate-600">({docs.length})</span>
      </h2>
      {docs.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <div className="panel divide-y divide-slate-800 overflow-hidden">
          {docs.map((d) => (
            <div key={d.id} className="flex items-center gap-4 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate text-slate-100">{d.title}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {d.docType} · {d.pageCount} pages · {d.chunkCount} chunks
                  {d.tableCount ? ` · ${d.tableCount} tables/charts` : ""} · {formatBytes(d.sizeBytes)} ·{" "}
                  {new Date(d.uploadedAt).toLocaleDateString()}
                </p>
                {d.status === "failed" && <p className="mt-0.5 text-xs text-rose-300">Failed: {d.error}</p>}
              </div>
              <StatusBadge status={d.status} />
              {d.status === "ready" && (
                <Link href={`/viewer/${d.id}`} className="text-xs text-sky-400 hover:underline">
                  Open
                </Link>
              )}
              {onDelete && (
                <button onClick={() => onDelete(d)} className="text-xs text-slate-500 hover:text-rose-400">
                  Delete
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: DocItem["status"] }) {
  const styles = {
    ready: "bg-emerald-400/10 text-emerald-300",
    processing: "bg-sky-400/10 text-sky-300",
    failed: "bg-rose-400/10 text-rose-300",
  };
  return <span className={`rounded-full px-2 py-0.5 text-xs ${styles[status]}`}>{status}</span>;
}
