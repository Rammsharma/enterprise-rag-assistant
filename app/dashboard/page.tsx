import { Nav } from "@/components/Nav";
import { getMetrics, type Metrics } from "@/lib/metrics";
import type { EvalSetupResult } from "@/lib/types";

export const dynamic = "force-dynamic";

// Categorical slots 1–3 of the validated dark palette (fixed order, never cycled).
// Validated all-pairs against the panel surface #0c111c: CVD ΔE ≥ 12.8, normal ΔE ≥ 19.4, contrast ≥ 3:1.
const SERIES = ["#338ced", "#e76624", "#00a888"];

const SETUP_LABELS: Record<EvalSetupResult["setup"], string> = {
  vector: "Vector only",
  hybrid: "Hybrid (vector + BM25)",
  hybrid_rerank: "Hybrid + rerank",
};

const METRICS: { key: keyof EvalSetupResult; label: string; hint: string; ratio?: boolean }[] = [
  { key: "hitRateAt5", label: "Hit@5", hint: "Correct page appears anywhere in the top 5" },
  { key: "precisionAt1", label: "P@1", hint: "The #1 result is from the correct page" },
  { key: "mrr", label: "MRR", hint: "Mean reciprocal rank of the first correct result", ratio: true },
  { key: "recallAt5", label: "R@5", hint: "Share of the gold page's chunks found in the top 5" },
  { key: "precisionAt5", label: "P@5", hint: "Share of the top 5 from the correct page (capped when a page has few chunks)" },
];

const STEP_LABELS: Record<string, string> = {
  rewrite: "Query rewrite",
  retrieve: "Hybrid search",
  rerank: "Rerank",
  generate: "Answer generation",
  total: "Total",
};

export default async function DashboardPage() {
  let metrics: Metrics | null = null;
  let error: string | null = null;
  try {
    metrics = await getMetrics();
  } catch (e) {
    error = (e as Error).message;
  }

  return (
    <>
      <Nav active="/dashboard" />
      <main className="mx-auto max-w-6xl px-4 py-8">
        <h1 className="text-2xl font-semibold text-white">System metrics</h1>
        <p className="mt-1 text-sm text-slate-400">
          Live numbers from this deployment: what&apos;s indexed, how well retrieval performs on a labelled test set, and how
          long each step takes.
        </p>

        {error || !metrics ? (
          <p className="panel mt-6 p-4 text-sm text-rose-300">Metrics are unavailable: {error}</p>
        ) : (
          <>
            <StatTiles m={metrics} />
            <EvalSection m={metrics} />
            <LatencySection m={metrics} />
            <HowItWorks />
          </>
        )}
      </main>
    </>
  );
}

function StatTiles({ m }: { m: Metrics }) {
  const tiles = [
    { label: "Documents", value: m.corpus.documents },
    { label: "Pages", value: m.corpus.pages },
    { label: "Chunks indexed", value: m.corpus.chunks },
    { label: "Tables & charts", value: m.corpus.visualChunks },
    { label: "Questions answered", value: m.queries.total },
  ];
  return (
    <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
      {tiles.map((t) => (
        <div key={t.label} className="panel p-4">
          <p className="text-xs text-slate-400">{t.label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-50">{t.value.toLocaleString()}</p>
        </div>
      ))}
    </section>
  );
}

function Legend({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap gap-4 text-xs text-slate-300">
      {items.map((label, i) => (
        <span key={label} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[i] }} />
          {label}
        </span>
      ))}
    </div>
  );
}

const fmt = (v: number, ratio?: boolean) => (ratio ? v.toFixed(3) : `${(v * 100).toFixed(1)}%`);

function EvalSection({ m }: { m: Metrics }) {
  if (!m.eval) {
    return (
      <section className="panel mt-6 p-5">
        <h2 className="font-medium text-slate-100">Retrieval quality</h2>
        <p className="mt-2 text-sm text-slate-400">
          No evaluation has been run yet. Run <code className="text-sky-300">npm run eval:generate</code>, review{" "}
          <code className="text-sky-300">eval/questions.json</code>, then <code className="text-sky-300">npm run eval</code>.
        </p>
      </section>
    );
  }

  const results = m.eval.results;
  const best = results.find((r) => r.setup === "hybrid_rerank");
  const base = results.find((r) => r.setup === "vector");
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <section className="panel mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-medium text-slate-100">Retrieval quality — ablation</h2>
          <p className="mt-1 text-xs text-slate-400">
            {m.eval.questionCount} labelled questions · run {new Date(m.eval.createdAt).toLocaleString()}
          </p>
        </div>
        {best && base && (
          <p className="text-sm text-slate-300">
            Hit@5 <span className="font-semibold text-slate-50">{fmt(base.hitRateAt5)}</span> →{" "}
            <span className="font-semibold text-slate-50">{fmt(best.hitRateAt5)}</span>
            <span className="text-slate-500"> with hybrid + rerank</span>
          </p>
        )}
      </div>

      <div className="mt-4">
        <Legend items={results.map((r) => SETUP_LABELS[r.setup])} />
      </div>

      {/* Grouped bars: metric groups on x, one bar per setup. One shared 0–1 axis. */}
      <div className="mt-4 flex gap-3">
        <div className="relative w-10 shrink-0 text-right text-[11px] text-slate-500" style={{ height: 220 }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ bottom: `${t * 100}%` }}>
              {t === 0 ? "0" : `${t * 100}%`}
            </span>
          ))}
        </div>
        <div className="flex-1">
          <div className="relative" style={{ height: 220 }}>
            {ticks.map((t) => (
              <div key={t} className="absolute inset-x-0 border-t border-slate-800" style={{ bottom: `${t * 100}%` }} />
            ))}
            <div className="relative grid h-full grid-cols-5 gap-4">
              {METRICS.map((metric) => (
                <div key={metric.key} className="flex h-full items-end justify-center gap-[2px]">
                  {results.map((r, i) => {
                    const v = r[metric.key] as number;
                    return (
                      <div key={r.setup} className="group relative flex h-full w-full max-w-7 items-end">
                        <div
                          className="w-full rounded-t-[4px] transition-opacity group-hover:opacity-80"
                          style={{ height: `${Math.max(v * 100, 0.5)}%`, background: SERIES[i] }}
                        />
                        <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-max -translate-x-1/2 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 shadow-lg group-hover:block">
                          <span className="text-slate-400">{SETUP_LABELS[r.setup]}</span> · {metric.label}{" "}
                          <span className="font-semibold text-slate-50">{fmt(v, metric.ratio)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className="mt-2 grid grid-cols-5 gap-4 text-center text-xs text-slate-300">
            {METRICS.map((metric) => (
              <span key={metric.key} title={metric.hint}>
                {metric.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <details className="mt-5 text-sm">
        <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Show as table</summary>
        <table className="mt-3 w-full text-left text-xs">
          <thead className="text-slate-400">
            <tr>
              <th className="py-1.5 pr-4 font-normal">Setup</th>
              {METRICS.map((mt) => (
                <th key={mt.key} className="py-1.5 pr-4 font-normal" title={mt.hint}>
                  {mt.label}
                </th>
              ))}
              <th className="py-1.5 font-normal">Avg search time</th>
            </tr>
          </thead>
          <tbody className="tabular-nums text-slate-200">
            {results.map((r) => (
              <tr key={r.setup} className="border-t border-slate-800">
                <td className="py-1.5 pr-4">{SETUP_LABELS[r.setup]}</td>
                {METRICS.map((mt) => (
                  <td key={mt.key} className="py-1.5 pr-4">
                    {fmt(r[mt.key] as number, mt.ratio)}
                  </td>
                ))}
                <td className="py-1.5">{r.avgMs} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="mt-3 space-y-0.5 text-xs text-slate-500">
          {METRICS.map((mt) => (
            <li key={mt.key}>
              <span className="text-slate-400">{mt.label}</span>: {mt.hint}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function LatencySection({ m }: { m: Metrics }) {
  if (m.latency.length === 0) {
    return (
      <section className="panel mt-6 p-5">
        <h2 className="font-medium text-slate-100">Latency</h2>
        <p className="mt-2 text-sm text-slate-400">No questions answered yet.</p>
      </section>
    );
  }
  const max = Math.max(...m.latency.map((r) => r.p95), 1);
  const sec = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`);

  return (
    <section className="panel mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-medium text-slate-100">Latency per step</h2>
          <p className="mt-1 text-xs text-slate-400">
            Last {m.latencySample} questions · {m.queries.retriedPct.toFixed(0)}% needed a second search
          </p>
        </div>
        <Legend items={["p50 (typical)", "p95 (slow cases)"]} />
      </div>

      <div className="mt-5 space-y-4">
        {m.latency.map((row) => (
          <div key={row.step} className="grid grid-cols-[130px_1fr] items-center gap-3">
            <span className={`text-xs ${row.step === "total" ? "font-medium text-slate-100" : "text-slate-300"}`}>
              {STEP_LABELS[row.step] ?? row.step}
            </span>
            <div className="space-y-[2px]">
              {[row.p50, row.p95].map((v, i) => (
                <div key={i} className="group relative flex items-center gap-2">
                  <div
                    className="h-3 rounded-r-[4px] transition-opacity group-hover:opacity-80"
                    style={{ width: `${Math.max((v / max) * 100, 0.5)}%`, background: SERIES[i] }}
                  />
                  {i === 1 && <span className="text-[11px] tabular-nums text-slate-400">{sec(v)}</span>}
                  <div className="pointer-events-none absolute bottom-full left-0 z-10 mb-1 hidden w-max rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 shadow-lg group-hover:block">
                    {STEP_LABELS[row.step] ?? row.step} · {i === 0 ? "p50" : "p95"}{" "}
                    <span className="font-semibold text-slate-50">{sec(v)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <details className="mt-5 text-sm">
        <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Show as table</summary>
        <table className="mt-3 w-full max-w-md text-left text-xs">
          <thead className="text-slate-400">
            <tr>
              <th className="py-1.5 font-normal">Step</th>
              <th className="py-1.5 font-normal">p50</th>
              <th className="py-1.5 font-normal">p95</th>
            </tr>
          </thead>
          <tbody className="tabular-nums text-slate-200">
            {m.latency.map((r) => (
              <tr key={r.step} className="border-t border-slate-800">
                <td className="py-1.5">{STEP_LABELS[r.step] ?? r.step}</td>
                <td className="py-1.5">{sec(r.p50)}</td>
                <td className="py-1.5">{sec(r.p95)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    ["Ingest", "PDF → page text → ~300-word chunks with overlap (fits the models' 512-token window) → Gemini vision turns tables & charts into text → bge-small embeddings (local)."],
    ["Retrieve", "Atlas Vector Search (HNSW, cosine) and Atlas Search (BM25) run in parallel, merged with Reciprocal Rank Fusion."],
    ["Rerank", "A MiniLM cross-encoder rescores the top 30 candidates and keeps 5."],
    ["Agent", "LangGraph.js rewrites follow-ups, grades the evidence, and searches again if it is weak."],
    ["Answer", "Gemini streams a grounded answer over Server-Sent Events, citing every claim to a page."],
  ];
  return (
    <section className="panel mt-6 p-5">
      <h2 className="font-medium text-slate-100">How it works</h2>
      <ol className="mt-3 grid gap-3 sm:grid-cols-5">
        {steps.map(([title, text], i) => (
          <li key={title} className="rounded-lg border border-slate-800 p-3">
            <p className="text-xs text-sky-300">
              {i + 1}. {title}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
