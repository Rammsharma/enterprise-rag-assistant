import { ObjectId } from "mongodb";
import { collections } from "./mongo";
import { savePdf, deletePdf } from "./gridfs";
import { extractPages } from "./pdf";
import { chunkPages } from "./chunker";
import { extractVisuals } from "./gemini";
import { embedDocuments } from "./models";
import { MAX_PDF_BYTES, MAX_PDF_MB, TEXT_INDEX, VECTOR_INDEX } from "./constants";
import type { ChunkKind, ChunkRecord, DocumentRecord } from "./types";

export { MAX_PDF_BYTES };

export interface IngestProgress {
  stage: "store" | "parse" | "visuals" | "embed" | "save" | "done" | "error";
  message: string;
  current?: number;
  total?: number;
  docId?: string;
}

export interface IngestOptions {
  buffer: Buffer;
  filename: string;
  ownerId: string;
  docType?: string;
  /** Gemini table/chart extraction. Uses one Gemini request per PDF. */
  visuals?: boolean;
  onProgress?: (p: IngestProgress) => void;
}

/** True if the bytes start with the PDF magic number "%PDF-". */
export function looksLikePdf(buffer: Buffer): boolean {
  return buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

/**
 * Full ingestion pipeline:
 * store file → extract page text → chunk → (tables/charts via Gemini) → embed → save chunks.
 */
export async function ingestPdf(opts: IngestOptions): Promise<string> {
  const { buffer, filename, ownerId, docType = "general", visuals = true } = opts;
  const progress = opts.onProgress ?? (() => {});
  const { documents, chunks } = await collections();

  if (!looksLikePdf(buffer)) throw new Error("File is not a PDF");
  if (buffer.length > MAX_PDF_BYTES) throw new Error(`PDF is larger than ${MAX_PDF_MB} MB`);

  progress({ stage: "store", message: "Saving file" });
  const fileId = await savePdf(buffer, filename, ownerId);
  const docId = new ObjectId();
  const uploadedAt = new Date();
  const title = filename.replace(/\.pdf$/i, "");

  const doc: DocumentRecord = {
    _id: docId,
    ownerId,
    title,
    docType,
    fileId,
    sizeBytes: buffer.length,
    pageCount: 0,
    chunkCount: 0,
    tableCount: 0,
    status: "processing",
    uploadedAt,
  };
  await documents.insertOne(doc);

  try {
    progress({ stage: "parse", message: "Extracting text page by page", docId: docId.toString() });
    const { pages, pageCount } = await extractPages(buffer);
    const textChunks = chunkPages(pages).map((c) => ({ ...c, kind: "text" as ChunkKind }));

    let visualChunks: { page: number; text: string; kind: ChunkKind }[] = [];
    if (visuals && process.env.DISABLE_VISION !== "true") {
      progress({ stage: "visuals", message: "Reading tables and charts with Gemini vision" });
      try {
        const blocks = await extractVisuals(buffer);
        visualChunks = blocks.map((b) => ({ page: b.page, text: b.markdown, kind: b.kind }));
      } catch (err) {
        // Vision is an enhancement: if the free quota is used up, keep going with text only.
        console.warn(`[ingest] table/chart extraction skipped for ${filename}:`, (err as Error).message);
      }
    }

    const all = [...textChunks, ...visualChunks];
    if (all.length === 0) {
      throw new Error("No text found. The PDF may be scanned images only.");
    }

    const vectors: number[][] = [];
    const batch = 32;
    for (let i = 0; i < all.length; i += batch) {
      progress({ stage: "embed", message: "Creating embeddings", current: i, total: all.length });
      // The title is prepended so a chunk like "Revenue rose 12%" still matches "Acme revenue".
      vectors.push(...(await embedDocuments(all.slice(i, i + batch).map((c) => `${title}\n${c.text}`))));
    }
    progress({ stage: "embed", message: "Creating embeddings", current: all.length, total: all.length });

    progress({ stage: "save", message: "Saving chunks" });
    const records: ChunkRecord[] = all.map((c, i) => ({
      _id: new ObjectId(),
      docId,
      ownerId,
      docType,
      uploadedAt,
      title,
      page: c.page,
      kind: c.kind,
      text: c.text,
      embedding: vectors[i],
    }));
    await chunks.insertMany(records);

    // Atlas Search indexes update asynchronously (usually ~1 s). Don't report
    // "ready" until the new chunks can actually be found, or a question asked
    // right after upload would search an index that doesn't have them yet.
    progress({ stage: "save", message: "Waiting for search indexes" });
    await waitUntilSearchable(docId, records[0].embedding, records.length);

    await documents.updateOne(
      { _id: docId },
      {
        $set: {
          status: "ready",
          pageCount,
          chunkCount: records.length,
          tableCount: visualChunks.length,
        },
      },
    );

    progress({ stage: "done", message: `Ready: ${records.length} chunks`, docId: docId.toString() });
    return docId.toString();
  } catch (err) {
    // Clean up so a failed upload leaves no half-indexed document behind.
    await chunks.deleteMany({ docId });
    await documents.updateOne({ _id: docId }, { $set: { status: "failed", error: (err as Error).message } });
    await deletePdf(fileId);
    throw err;
  }
}

/** Polls both search indexes until they return this document's chunks (max ~30 s). */
async function waitUntilSearchable(docId: ObjectId, sampleVector: number[], expected: number) {
  const { chunks } = await collections();
  for (let attempt = 0; attempt < 30; attempt++) {
    const [vec, kw] = await Promise.all([
      chunks
        .aggregate([
          {
            $vectorSearch: {
              index: VECTOR_INDEX,
              path: "embedding",
              queryVector: sampleVector,
              numCandidates: expected * 10,
              limit: expected,
              filter: { docId },
            },
          },
          { $count: "n" },
        ])
        .toArray(),
      chunks
        .aggregate([
          { $search: { index: TEXT_INDEX, equals: { path: "docId", value: docId }, count: { type: "total" } } },
          { $limit: 1 },
          { $project: { _id: 0, total: "$$SEARCH_META.count.total" } },
        ])
        .toArray(),
    ]);
    if ((vec[0]?.n ?? 0) >= expected && (kw[0]?.total ?? 0) >= expected) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.warn(`[ingest] ${docId} not fully searchable after 30 s; it will appear shortly.`);
}

/** Deletes a document, its chunks and its file. */
export async function deleteDocument(docId: ObjectId) {
  const { documents, chunks } = await collections();
  const doc = await documents.findOne({ _id: docId });
  if (!doc) return;
  await chunks.deleteMany({ docId });
  await deletePdf(doc.fileId);
  await documents.deleteOne({ _id: docId });
}
