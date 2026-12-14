import {
  env,
  pipeline,
  AutoTokenizer,
  AutoModelForSequenceClassification,
  type FeatureExtractionPipeline,
  type PreTrainedTokenizer,
  type PreTrainedModel,
} from "@huggingface/transformers";

/**
 * Local ML models, run on the CPU with Transformers.js (ONNX runtime).
 * No API calls, no cost, no rate limits. Models download once (~60 MB) and are cached.
 */

import { EMBEDDING_MODEL, RERANK_MODEL } from "./constants";
export { EMBEDDING_MODEL, EMBEDDING_DIMS, RERANK_MODEL } from "./constants";

// bge models were trained with this instruction in front of search queries (not documents).
const BGE_QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

// Where downloaded models are stored. On Vercel only /tmp is writable, so models download
// there on a cold start (~60 MB, a few seconds) and are reused while the instance stays warm.
if (process.env.MODEL_CACHE_DIR) env.cacheDir = process.env.MODEL_CACHE_DIR;
else if (process.env.VERCEL) env.cacheDir = "/tmp/models";

// Load each model once per server process and share it between requests.
const g = globalThis as unknown as {
  _embedder?: Promise<FeatureExtractionPipeline>;
  _reranker?: Promise<{ tokenizer: PreTrainedTokenizer; model: PreTrainedModel }>;
};

function embedder() {
  g._embedder ??= pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: "q8" }) as Promise<FeatureExtractionPipeline>;
  return g._embedder;
}

function reranker() {
  g._reranker ??= (async () => ({
    tokenizer: await AutoTokenizer.from_pretrained(RERANK_MODEL),
    model: await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, { dtype: "q8" }),
  }))();
  return g._reranker;
}

/** Embeds document chunks in batches. Returns one normalized 384-dim vector per text. */
export async function embedDocuments(texts: string[], batchSize = 16): Promise<number[][]> {
  const model = await embedder();
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const out = await model(texts.slice(i, i + batchSize), { pooling: "cls", normalize: true });
    vectors.push(...(out.tolist() as number[][]));
  }
  return vectors;
}

export async function embedQuery(query: string): Promise<number[]> {
  const model = await embedder();
  const out = await model(BGE_QUERY_PREFIX + query, { pooling: "cls", normalize: true });
  return (out.tolist() as number[][])[0];
}

/**
 * Cross-encoder reranking: reads (question, passage) together and returns a
 * relevance score per passage. Higher is better; roughly > 0 means relevant.
 */
export async function rerankScores(query: string, passages: string[]): Promise<number[]> {
  if (passages.length === 0) return [];
  const { tokenizer, model } = await reranker();
  const scores: number[] = [];
  const batchSize = 16;
  for (let i = 0; i < passages.length; i += batchSize) {
    const batch = passages.slice(i, i + batchSize);
    const inputs = tokenizer(new Array(batch.length).fill(query), {
      text_pair: batch,
      padding: true,
      truncation: true,
      max_length: 512,
    });
    const { logits } = await model(inputs);
    scores.push(...(logits.tolist() as number[][]).map((row) => row[0]));
  }
  return scores;
}

/** Loads both models up front (used by the Docker build so the first user request is fast). */
export async function warmUpModels() {
  await embedQuery("warm up");
  await rerankScores("warm up", ["warm up"]);
}
