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

/**
 * Largest PDF accepted, in MB. Vercel rejects request bodies over 4.5 MB, so set
 * NEXT_PUBLIC_MAX_PDF_MB=4 there. Read at build time, so the browser sees the same value.
 */
export const MAX_PDF_MB = Number(process.env.NEXT_PUBLIC_MAX_PDF_MB) || 10;
export const MAX_PDF_BYTES = MAX_PDF_MB * 1024 * 1024;
