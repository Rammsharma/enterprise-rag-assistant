import { collections } from "./mongo";
import type { EvalSetupResult } from "./types";

export interface LatencyRow {
  step: string;
  p50: number;
  p95: number;
}

export interface Metrics {
  corpus: { documents: number; chunks: number; visualChunks: number; pages: number };
  queries: { total: number; retriedPct: number };
  latency: LatencyRow[];
  latencySample: number;
  eval: { questionCount: number; createdAt: string; results: EvalSetupResult[] } | null;
}

const STEP_ORDER = ["rewrite", "retrieve", "rerank", "generate", "total"];

/** p-th percentile (0–100) of a list of numbers, nearest-rank method. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(Math.max(rank, 0), sorted.length - 1)];
}

/** Aggregate numbers only: no document text or questions leave this function. */
export async function getMetrics(): Promise<Metrics> {
  const { documents, chunks, queryLogs, evalRuns } = await collections();

  const [docAgg] = await documents
    .aggregate<{ documents: number; pages: number }>([
      { $match: { status: "ready" } },
      { $group: { _id: null, documents: { $sum: 1 }, pages: { $sum: "$pageCount" } } },
    ])
    .toArray();
  const [chunkCount, visualChunks, totalQueries, retried] = await Promise.all([
    chunks.estimatedDocumentCount(),
    chunks.countDocuments({ kind: { $in: ["table", "chart"] } }),
    queryLogs.estimatedDocumentCount(),
    queryLogs.countDocuments({ retried: true }),
  ]);

  const logs = await queryLogs
    .find({}, { projection: { stepsMs: 1, totalMs: 1 } })
    .sort({ createdAt: -1 })
    .limit(500)
    .toArray();

  const byStep: Record<string, number[]> = {};
  for (const log of logs) {
    for (const [step, ms] of Object.entries(log.stepsMs ?? {})) {
      // Retries are folded into the main step so p95 shows the real cost of a retry.
      const key = step.replace(/_retry$/, "");
      if (key === "reformulate") continue;
      (byStep[key] ??= []).push(ms);
    }
    (byStep.total ??= []).push(log.totalMs);
  }
  const latency = STEP_ORDER.filter((s) => byStep[s]?.length).map((step) => ({
    step,
    p50: percentile(byStep[step], 50),
    p95: percentile(byStep[step], 95),
  }));

  const latestEval = await evalRuns.find().sort({ createdAt: -1 }).limit(1).next();

  return {
    corpus: {
      documents: docAgg?.documents ?? 0,
      pages: docAgg?.pages ?? 0,
      chunks: chunkCount,
      visualChunks,
    },
    queries: { total: totalQueries, retriedPct: totalQueries ? (retried / totalQueries) * 100 : 0 },
    latency,
    latencySample: logs.length,
    eval: latestEval
      ? {
          questionCount: latestEval.questionCount,
          createdAt: latestEval.createdAt.toISOString(),
          results: latestEval.results,
        }
      : null,
  };
}
