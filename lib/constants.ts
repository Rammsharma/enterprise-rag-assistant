/**
 * Shared constants with no imports, so lightweight scripts (like setup-indexes)
 * can use them without loading the ML runtime.
 */

export const EMBEDDING_MODEL = "Xenova/bge-small-en-v1.5";
export const EMBEDDING_DIMS = 384;
export const RERANK_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2";

/** Atlas Vector Search index on chunks.embedding. */
export const VECTOR_INDEX = "chunks_vector";
/** Atlas Search (BM25) index on chunks.text and chunks.title. */
export const TEXT_INDEX = "chunks_text";
