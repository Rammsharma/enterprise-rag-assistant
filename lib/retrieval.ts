import { ObjectId, type Document } from "mongodb";
import { collections } from "./mongo";
import { embedQuery, rerankScores } from "./models";
import { SHARED_OWNER, type ChunkKind, type SearchFilters } from "./types";

import { TEXT_INDEX, VECTOR_INDEX } from "./constants";
export { TEXT_INDEX, VECTOR_INDEX } from "./constants";

export interface Candidate {
  chunkId: string;
  docId: string;
  title: string;
  page: number;
  kind: ChunkKind;
  text: string;
  vectorRank?: number;
  keywordRank?: number;
  /** Reciprocal Rank Fusion score. */
  rrf: number;
  /** Cross-encoder score (only after reranking). */
  rerank?: number;
}

const RESULT_FIELDS = { _id: 1, docId: 1, title: 1, page: 1, kind: 1, text: 1 };

function toCandidate(d: Document): Candidate {
  return {
    chunkId: d._id.toString(),
    docId: d.docId.toString(),
    title: d.title,
    page: d.page,
    kind: d.kind,
    text: d.text,
    rrf: 0,
  };
}

/** Users see their own documents plus the shared demo corpus. */
function owners(userId: string) {
  return [userId, SHARED_OWNER];
}

function validObjectIds(ids?: string[]) {
  return (ids ?? []).filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
}

/** Pre-filter in Vector Search syntax (MQL). Fields must be "filter" fields in the index. */
function vectorFilter(userId: string, f: SearchFilters): Document {
  const and: Document[] = [{ ownerId: { $in: owners(userId) } }];
  const docIds = validObjectIds(f.docIds);
  if (docIds.length) and.push({ docId: { $in: docIds } });
  if (f.docTypes?.length) and.push({ docType: { $in: f.docTypes } });
  if (f.uploadedAfter) and.push({ uploadedAt: { $gte: new Date(f.uploadedAfter) } });
  if (f.uploadedBefore) and.push({ uploadedAt: { $lte: endOfDay(f.uploadedBefore) } });
  return and.length === 1 ? and[0] : { $and: and };
}

/** The same pre-filter in Atlas Search syntax. */
function keywordFilter(userId: string, f: SearchFilters): Document[] {
  const filter: Document[] = [{ in: { path: "ownerId", value: owners(userId) } }];
  const docIds = validObjectIds(f.docIds);
  if (docIds.length) filter.push({ in: { path: "docId", value: docIds } });
  if (f.docTypes?.length) filter.push({ in: { path: "docType", value: f.docTypes } });
  if (f.uploadedAfter || f.uploadedBefore) {
    const range: Document = { path: "uploadedAt" };
    if (f.uploadedAfter) range.gte = new Date(f.uploadedAfter);
    if (f.uploadedBefore) range.lte = endOfDay(f.uploadedBefore);
    filter.push({ range });
  }
  return filter;
}

function endOfDay(date: string) {
  const d = new Date(date);
  d.setUTCHours(23, 59, 59, 999);
  return d;
}

/** Semantic search: nearest neighbours of the question's embedding (HNSW index). */
export async function vectorSearch(
  query: string,
  userId: string,
  filters: SearchFilters = {},
  limit = 20,
  queryVector?: number[],
): Promise<Candidate[]> {
  const { chunks } = await collections();
  const vector = queryVector ?? (await embedQuery(query));
  const docs = await chunks
    .aggregate([
      {
        $vectorSearch: {
          index: VECTOR_INDEX,
          path: "embedding",
          queryVector: vector,
          // Explore more of the graph than we return: better accuracy for a small cost.
          numCandidates: limit * 10,
          limit,
          filter: vectorFilter(userId, filters),
        },
      },
      { $project: RESULT_FIELDS },
    ])
    .toArray();
  return docs.map((d, i) => ({ ...toCandidate(d), vectorRank: i + 1 }));
}

/** Keyword search: BM25 over chunk text and document title (Lucene, English analyzer). */
export async function keywordSearch(
  query: string,
  userId: string,
  filters: SearchFilters = {},
  limit = 20,
): Promise<Candidate[]> {
  const { chunks } = await collections();
  const docs = await chunks
    .aggregate([
      {
        $search: {
          index: TEXT_INDEX,
          compound: {
            must: [{ text: { query, path: ["text", "title"] } }],
            filter: keywordFilter(userId, filters),
          },
        },
      },
      { $limit: limit },
      { $project: RESULT_FIELDS },
    ])
    .toArray();
  return docs.map((d, i) => ({ ...toCandidate(d), keywordRank: i + 1 }));
}

/**
 * Reciprocal Rank Fusion: score = Σ 1 / (k + rank) over every list a chunk appears in.
 * Uses ranks, not raw scores, so cosine (0–1) and BM25 (0–25+) can be combined fairly.
 */
export function reciprocalRankFusion(lists: Candidate[][], k = 60): Candidate[] {
  const merged = new Map<string, Candidate>();
  for (const list of lists) {
    list.forEach((c, i) => {
      const existing = merged.get(c.chunkId) ?? { ...c, rrf: 0 };
      existing.rrf += 1 / (k + i + 1);
      existing.vectorRank ??= c.vectorRank;
      existing.keywordRank ??= c.keywordRank;
      merged.set(c.chunkId, existing);
    });
  }
  return [...merged.values()].sort((a, b) => b.rrf - a.rrf);
}

/** Vector + keyword search in parallel, fused with RRF. */
export async function hybridSearch(
  query: string,
  userId: string,
  filters: SearchFilters = {},
  perList = 20,
): Promise<Candidate[]> {
  const [vec, kw] = await Promise.all([
    vectorSearch(query, userId, filters, perList),
    keywordSearch(query, userId, filters, perList),
  ]);
  return reciprocalRankFusion([vec, kw]);
}

/** Cross-encoder reranking: rescore candidates against the question and keep the best `topK`. */
export async function rerank(query: string, candidates: Candidate[], topK = 5): Promise<Candidate[]> {
  const scores = await rerankScores(
    query,
    candidates.map((c) => `${c.title}\n${c.text}`),
  );
  return candidates
    .map((c, i) => ({ ...c, rerank: scores[i] }))
    .sort((a, b) => (b.rerank ?? 0) - (a.rerank ?? 0))
    .slice(0, topK);
}
