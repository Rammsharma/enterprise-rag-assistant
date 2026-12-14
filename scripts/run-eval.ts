/**
 * Measures retrieval quality for three setups (an ablation study) and saves the
 * result to MongoDB, where the /dashboard page shows it.
 *
 *   npm run eval
 *
 *   A. vector          — Atlas Vector Search only, top 5
 *   B. hybrid          — vector + BM25, fused with RRF, top 5
 *   C. hybrid_rerank   — hybrid top 30 → cross-encoder → top 5   (what the app uses)
 *
 * A retrieved chunk is "relevant" if it is on the same document AND page as the
 * chunk the question was written from.
 */
import "./_env";
import { readFile } from "node:fs/promises";
import { ObjectId } from "mongodb";
import { flag } from "./_env";
import { closeMongo, collections } from "../lib/mongo";
import { hybridSearch, rerank, vectorSearch, type Candidate } from "../lib/retrieval";
import type { EvalSetupResult } from "../lib/types";
import type { EvalQuestion } from "./gen-eval";

const K = 5;
// The eval runs as a user who owns nothing, so it searches exactly the shared corpus.
const EVAL_USER = "eval-runner";

type Setup = EvalSetupResult["setup"];

const setups: Record<Setup, (q: string) => Promise<Candidate[]>> = {
  vector: (q) => vectorSearch(q, EVAL_USER, {}, K),
  hybrid: async (q) => (await hybridSearch(q, EVAL_USER)).slice(0, K),
  hybrid_rerank: async (q) => rerank(q, (await hybridSearch(q, EVAL_USER)).slice(0, 30), K),
};

async function main() {
  const all: EvalQuestion[] = JSON.parse(await readFile("eval/questions.json", "utf8"));
  const questions = flag("all") ? all : all.filter((q) => q.reviewed);
  if (questions.length === 0) {
    console.error(
      'No reviewed questions. Review eval/questions.json and set "reviewed": true, or pass --all to include unreviewed ones.',
    );
    process.exit(1);
  }
  console.log(`Evaluating ${questions.length} questions × ${Object.keys(setups).length} setups…\n`);

  const { chunks, evalRuns } = await collections();

  // How many chunks exist on each gold page (the denominator for recall).
  const relevantCount = new Map<string, number>();
  for (const q of questions) {
    const key = `${q.docId}:${q.page}`;
    if (!relevantCount.has(key)) {
      relevantCount.set(key, await chunks.countDocuments({ docId: new ObjectId(q.docId), page: q.page }));
    }
  }

  const results: EvalSetupResult[] = [];
  for (const [name, search] of Object.entries(setups) as [Setup, (q: string) => Promise<Candidate[]>][]) {
    let p1 = 0, p5 = 0, hit = 0, recall = 0, rr = 0, ms = 0;

    for (const q of questions) {
      const t0 = Date.now();
      const top = await search(q.question);
      ms += Date.now() - t0;

      const relevant = top.map((c) => c.docId === q.docId && c.page === q.page);
      const found = relevant.filter(Boolean).length;
      const firstRank = relevant.indexOf(true);
      const totalRelevant = Math.max(relevantCount.get(`${q.docId}:${q.page}`) ?? 1, 1);

      p1 += relevant[0] ? 1 : 0;
      p5 += found / K;
      hit += found > 0 ? 1 : 0;
      recall += Math.min(found / totalRelevant, 1);
      rr += firstRank >= 0 ? 1 / (firstRank + 1) : 0;
    }

    const n = questions.length;
    const r: EvalSetupResult = {
      setup: name,
      precisionAt1: p1 / n,
      precisionAt5: p5 / n,
      hitRateAt5: hit / n,
      recallAt5: recall / n,
      mrr: rr / n,
      avgMs: Math.round(ms / n),
    };
    results.push(r);
    console.log(
      `${name.padEnd(14)} P@1 ${pct(r.precisionAt1)}  P@5 ${pct(r.precisionAt5)}  Hit@5 ${pct(r.hitRateAt5)}  ` +
        `R@5 ${pct(r.recallAt5)}  MRR ${r.mrr.toFixed(3)}  ${r.avgMs} ms/query`,
    );
  }

  await evalRuns.insertOne({ questionCount: questions.length, results, createdAt: new Date() });
  console.log("\nSaved to MongoDB. Open /dashboard to see it.");
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(6);

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeMongo);
