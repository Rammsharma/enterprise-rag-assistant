"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

interface Chunk {
  page: number;
  kind: "text" | "table" | "chart";
  text: string;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * PDF viewer built on pdf.js:
 * 1. render the page onto a <canvas>
 * 2. read the page's text items, each with its position
 * 3. find the items that belong to the cited chunk and draw highlight boxes over them
 */
export default function ViewerClient({
  docId,
  title,
  pageCount,
  initialPage,
  chunkId,
}: {
  docId: string;
  title: string;
  pageCount: number;
  initialPage: number;
  chunkId?: string;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(initialPage);
  const [chunk, setChunk] = useState<Chunk | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const firstBoxRef = useRef<HTMLDivElement>(null);

  // Load pdf.js (browser only) and the document.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";
        const doc = await pdfjs.getDocument({ url: `/api/docs/${docId}/file`, withCredentials: true }).promise;
        if (!cancelled) setPdf(doc);
      } catch (e) {
        if (!cancelled) setError(`Could not load PDF: ${(e as Error).message}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docId]);

  // Load the cited chunk's text.
  useEffect(() => {
    if (!chunkId) return;
    fetch(`/api/chunks/${chunkId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => c && setChunk(c));
  }, [chunkId]);

  // Render the current page and compute highlight boxes.
  useEffect(() => {
    if (!pdf || !canvasRef.current || !wrapRef.current) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;

    (async () => {
      const pdfjs = await import("pdfjs-dist");
      const p = await pdf.getPage(page);
      const base = p.getViewport({ scale: 1 });
      const available = Math.min(wrapRef.current!.clientWidth - 32, 1100);
      const viewport = p.getViewport({ scale: (available / base.width) * zoom });

      const canvas = canvasRef.current!;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const ctx = canvas.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      task = p.render({ canvasContext: ctx, viewport });
      await task.promise;
      if (cancelled) return;

      if (!chunk || chunk.page !== page || chunk.kind !== "text") {
        setBoxes([]);
        return;
      }

      const target = ` ${normalize(chunk.text)} `;
      const content = await p.getTextContent();
      const items = content.items.filter((it): it is typeof it & { str: string; transform: number[]; width: number } => "str" in it);

      // An item belongs to the chunk if its text appears inside the chunk text.
      const matched = items.map((it) => {
        const s = normalize(it.str);
        return s.length >= 4 && target.includes(s);
      });
      // Short items (e.g. "of", "12%") count only if their neighbours matched.
      const keep = matched.map(
        (m, i) => m || (normalize(items[i].str).length > 0 && matched[i - 1] && matched[i + 1]),
      );

      const next: Box[] = [];
      items.forEach((it, i) => {
        if (!keep[i]) return;
        const tx = pdfjs.Util.transform(viewport.transform, it.transform);
        const height = Math.hypot(tx[2], tx[3]);
        next.push({ left: tx[4], top: tx[5] - height, width: it.width * viewport.scale, height: height * 1.15 });
      });
      if (!cancelled) setBoxes(next);
    })().catch((e) => {
      if ((e as Error)?.name !== "RenderingCancelledException") setError((e as Error).message);
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, chunk, zoom]);

  useEffect(() => {
    firstBoxRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [boxes]);

  const total = pdf?.numPages ?? pageCount;
  const onCitedPage = chunk && chunk.page === page;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-950/60 px-4 py-2 text-sm">
        <p className="min-w-0 flex-1 truncate font-medium text-slate-100">{title}</p>
        <div className="flex items-center gap-1">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="rounded px-2 py-1 text-slate-300 hover:bg-slate-800 disabled:opacity-30">
            ‹
          </button>
          <span className="w-24 text-center text-slate-400">
            Page {page} / {total || "…"}
          </span>
          <button onClick={() => setPage((p) => Math.min(total, p + 1))} disabled={page >= total} className="rounded px-2 py-1 text-slate-300 hover:bg-slate-800 disabled:opacity-30">
            ›
          </button>
        </div>
        <div className="flex items-center gap-1 text-slate-400">
          <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} className="rounded px-2 py-1 hover:bg-slate-800">−</button>
          <span className="w-12 text-center">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))} className="rounded px-2 py-1 hover:bg-slate-800">+</button>
        </div>
        {chunk && !onCitedPage && (
          <button onClick={() => setPage(chunk.page)} className="rounded-md bg-amber-400/15 px-2 py-1 text-xs text-amber-200">
            Back to cited page {chunk.page}
          </button>
        )}
      </div>

      {chunk && onCitedPage && chunk.kind !== "text" && (
        <div className="border-b border-amber-400/20 bg-amber-400/10 px-4 py-2 text-xs text-amber-100">
          The cited source is a {chunk.kind} on this page, read by Gemini vision:
          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap font-mono text-amber-50/80">{chunk.text}</pre>
        </div>
      )}
      {chunk && onCitedPage && chunk.kind === "text" && boxes.length === 0 && pdf && (
        <div className="border-b border-slate-800 px-4 py-2 text-xs text-slate-400">
          Cited text is on this page (exact highlight unavailable for this PDF&apos;s text layout).
        </div>
      )}

      <div ref={wrapRef} className="flex-1 overflow-auto bg-slate-900/60 p-4">
        {error ? (
          <p className="text-sm text-rose-300">{error}</p>
        ) : (
          <div className="relative mx-auto w-fit shadow-2xl shadow-black/50">
            <canvas ref={canvasRef} className="block bg-white" />
            {boxes.map((b, i) => (
              <div key={i} ref={i === 0 ? firstBoxRef : undefined} className="pdf-highlight" style={b} />
            ))}
            {!pdf && <p className="p-8 text-sm text-slate-400">Loading PDF…</p>}
          </div>
        )}
      </div>
    </div>
  );
}
