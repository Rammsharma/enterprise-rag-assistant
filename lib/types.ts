import type { ObjectId } from "mongodb";

/** Documents bulk-ingested by the scripts are visible to every signed-in user. */
export const SHARED_OWNER = "shared";

export type ChunkKind = "text" | "table" | "chart";

export type DocStatus = "processing" | "ready" | "failed";

/** One uploaded PDF. The file bytes live in GridFS under `fileId`. */
export interface DocumentRecord {
  _id: ObjectId;
  ownerId: string;
  title: string;
  /** Free-form category used by the chat filters, e.g. "10-K", "research", "policy". */
  docType: string;
  fileId: ObjectId;
  sizeBytes: number;
  pageCount: number;
  chunkCount: number;
  tableCount: number;
  status: DocStatus;
  error?: string;
  uploadedAt: Date;
}

/** One searchable piece of a document. Indexed by Vector Search and Atlas Search. */
export interface ChunkRecord {
  _id: ObjectId;
  docId: ObjectId;
  ownerId: string;
  /** Copied from the document so both search indexes can pre-filter on them. */
  docType: string;
  uploadedAt: Date;
  title: string;
  page: number;
  kind: ChunkKind;
  text: string;
  embedding: number[];
}

export interface Source {
  n: number;
  chunkId: string;
  docId: string;
  title: string;
  page: number;
  kind: ChunkKind;
  snippet: string;
  score: number;
}

export interface StepEvent {
  name: string;
  label: string;
  detail?: string;
  ms?: number;
}

export interface MessageRecord {
  role: "user" | "ai";
  content: string;
  sources?: Source[];
  steps?: StepEvent[];
  createdAt: Date;
}

export interface ConversationRecord {
  _id: ObjectId;
  ownerId: string;
  title: string;
  docIds: string[];
  messages: MessageRecord[];
  createdAt: Date;
  updatedAt: Date;
}

export interface QueryLogRecord {
  ownerId: string;
  question: string;
  stepsMs: Record<string, number>;
  totalMs: number;
  retried: boolean;
  topScore: number;
  createdAt: Date;
}

export interface EvalSetupResult {
  setup: "vector" | "hybrid" | "hybrid_rerank";
  precisionAt1: number;
  precisionAt5: number;
  hitRateAt5: number;
  recallAt5: number;
  mrr: number;
  avgMs: number;
}

export interface EvalRunRecord {
  _id?: ObjectId;
  questionCount: number;
  results: EvalSetupResult[];
  createdAt: Date;
}

/** Filters chosen in the chat UI. All optional; empty means "everything I can see". */
export interface SearchFilters {
  docIds?: string[];
  docTypes?: string[];
  uploadedAfter?: string;
  uploadedBefore?: string;
}
