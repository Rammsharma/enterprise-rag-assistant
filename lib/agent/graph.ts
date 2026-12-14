import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
import type { RunnableConfig } from "@langchain/core/runnables";
import { complete } from "../gemini";
import { hybridSearch, rerank, type Candidate } from "../retrieval";
import type { SearchFilters, StepEvent } from "../types";

/**
 * The retrieval agent, built as a LangGraph state graph:
 *
 *   START → rewrite → retrieve → rerank → grade ──(good)──→ END
 *                        ▲                  │
 *                        └── reformulate ◄──┘ (weak, max 1 retry)
 *
 * The graph finds the evidence. The answer itself is streamed afterwards
 * (see lib/answer.ts) so tokens can go to the browser as they arrive.
 */

/**
 * Retry the search when the best cross-encoder score is below this. Measured on the
 * test report: clearly relevant chunks scored +1.8 to +8.4, a relevant fact inside a
 * long chunk −1.4, off-topic chunks about −10.
 */
export const GRADE_THRESHOLD = -2;
const MAX_RETRIES = 1;
const CANDIDATES_TO_RERANK = 30;
const TOP_K = 5;

export interface ChatTurn {
  role: "user" | "ai";
  content: string;
}

const AgentState = Annotation.Root({
  question: Annotation<string>,
  history: Annotation<ChatTurn[]>,
  userId: Annotation<string>,
  filters: Annotation<SearchFilters>,
  /** The user's question made standalone (after rewrite). Reranking always scores against this. */
  standalone: Annotation<string>,
  /** What we search with. Starts as `standalone`; the reformulate step may change it. */
  searchQuery: Annotation<string>,
  candidates: Annotation<Candidate[]>,
  top: Annotation<Candidate[]>,
  attempts: Annotation<number>,
  stepsMs: Annotation<Record<string, number>>({
    reducer: (a, b) => ({ ...a, ...b }),
    default: () => ({}),
  }),
});

export type AgentStateType = typeof AgentState.State;

type Emit = (step: StepEvent) => void;

function emitter(config?: RunnableConfig): Emit {
  return (config?.configurable?.emit as Emit | undefined) ?? (() => {});
}

/** Runs a step, measures how long it took, and reports it to the UI. */
async function timed<T>(
  config: RunnableConfig | undefined,
  name: string,
  label: string,
  fn: () => Promise<{ result: T; detail?: string }>,
): Promise<{ result: T; ms: number }> {
  const emit = emitter(config);
  emit({ name, label });
  const start = Date.now();
  const { result, detail } = await fn();
  const ms = Date.now() - start;
  emit({ name, label, detail, ms });
  return { result, ms };
}

async function rewriteNode(state: AgentStateType, config?: RunnableConfig) {
  const { result, ms } = await timed(config, "rewrite", "Understanding the question", async () => {
    if (state.history.length === 0) return { result: state.question, detail: "standalone question" };
    const recent = state.history
      .slice(-6)
      .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content.slice(0, 500)}`)
      .join("\n");
    try {
      const rewritten = await complete(
        `Rewrite the follow-up question so it can be understood without the conversation. ` +
          `Keep names, numbers and years. Return only the rewritten question.\n\n` +
          `Conversation:\n${recent}\n\nFollow-up question: ${state.question}`,
      );
      return { result: rewritten || state.question, detail: `→ "${rewritten}"` };
    } catch {
      return { result: state.question, detail: "rewrite skipped (Gemini unavailable)" };
    }
  });
  return { standalone: result, searchQuery: result, stepsMs: { rewrite: ms } };
}

async function retrieveNode(state: AgentStateType, config?: RunnableConfig) {
  const { result, ms } = await timed(config, "retrieve", "Hybrid search (vector + BM25)", async () => {
    const fused = await hybridSearch(state.searchQuery, state.userId, state.filters);
    const docs = new Set(fused.map((c) => c.docId)).size;
    const both = fused.filter((c) => c.vectorRank && c.keywordRank).length;
    return {
      result: fused.slice(0, CANDIDATES_TO_RERANK),
      detail: `${fused.length} candidates from ${docs} doc${docs === 1 ? "" : "s"} · ${both} found by both`,
    };
  });
  const key = state.attempts > 0 ? "retrieve_retry" : "retrieve";
  return { candidates: result, stepsMs: { [key]: ms } };
}

async function rerankNode(state: AgentStateType, config?: RunnableConfig) {
  const { result, ms } = await timed(config, "rerank", "Reranking with cross-encoder", async () => {
    // Score against the user's question, not the reformulated search query, so scores
    // from both attempts are comparable. On a retry, keep the best of both attempts:
    // a reformulated search must never throw away good evidence found the first time.
    const fresh = await rerank(state.standalone, state.candidates, TOP_K);
    const merged = new Map(state.top.map((c) => [c.chunkId, c]));
    for (const c of fresh) {
      const prev = merged.get(c.chunkId);
      if (!prev || (c.rerank ?? -Infinity) > (prev.rerank ?? -Infinity)) merged.set(c.chunkId, c);
    }
    const top = [...merged.values()].sort((a, b) => (b.rerank ?? 0) - (a.rerank ?? 0)).slice(0, TOP_K);
    const best = top[0]?.rerank;
    return {
      result: top,
      detail: `${state.candidates.length} → ${top.length}${best !== undefined ? ` · best score ${best.toFixed(2)}` : ""}`,
    };
  });
  const key = state.attempts > 0 ? "rerank_retry" : "rerank";
  return { top: result, stepsMs: { [key]: ms } };
}

function bestScore(state: AgentStateType) {
  return state.top[0]?.rerank ?? Number.NEGATIVE_INFINITY;
}

async function gradeNode(state: AgentStateType, config?: RunnableConfig) {
  const emit = emitter(config);
  const best = bestScore(state);
  const good = best >= GRADE_THRESHOLD;
  const canRetry = state.attempts < MAX_RETRIES;
  emit({
    name: "grade",
    label: "Checking evidence quality",
    detail: good
      ? "evidence looks relevant"
      : canRetry
        ? "evidence is weak, trying a different search"
        : "evidence is weak, answering carefully",
    ms: 0,
  });
  return {};
}

function routeAfterGrade(state: AgentStateType): "reformulate" | typeof END {
  if (bestScore(state) >= GRADE_THRESHOLD) return END;
  return state.attempts < MAX_RETRIES ? "reformulate" : END;
}

async function reformulateNode(state: AgentStateType, config?: RunnableConfig) {
  const { result, ms } = await timed(config, "reformulate", "Reformulating the search", async () => {
    try {
      const q = await complete(
        `A document search for the query below returned weak results. Write ONE different search ` +
          `query for the same information, using synonyms and the terms a formal report would use. ` +
          `Return only the query.\n\nQuery: ${state.searchQuery}`,
      );
      return { result: q || state.searchQuery, detail: `→ "${q}"` };
    } catch {
      return { result: state.searchQuery, detail: "skipped (Gemini unavailable)" };
    }
  });
  return { searchQuery: result, attempts: state.attempts + 1, stepsMs: { reformulate: ms } };
}

export const retrievalAgent = new StateGraph(AgentState)
  .addNode("rewrite", rewriteNode)
  .addNode("retrieve", retrieveNode)
  .addNode("rerank", rerankNode)
  .addNode("grade", gradeNode)
  .addNode("reformulate", reformulateNode)
  .addEdge(START, "rewrite")
  .addEdge("rewrite", "retrieve")
  .addEdge("retrieve", "rerank")
  .addEdge("rerank", "grade")
  .addConditionalEdges("grade", routeAfterGrade, ["reformulate", END])
  .addEdge("reformulate", "retrieve")
  .compile();

export async function runRetrievalAgent(
  input: { question: string; history: ChatTurn[]; userId: string; filters: SearchFilters },
  emit: Emit,
): Promise<AgentStateType> {
  return retrievalAgent.invoke(
    { ...input, standalone: input.question, searchQuery: input.question, candidates: [], top: [], attempts: 0 },
    { configurable: { emit } },
  );
}
