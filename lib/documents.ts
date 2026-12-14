import type { ObjectId } from "mongodb";
import { collections } from "./mongo";
import { deletePdf } from "./gridfs";

/**
 * Deletes a document, its chunks and its PDF file.
 * Kept apart from ingest.ts so routes that only delete don't load the PDF parser or ML models.
 */
export async function deleteDocument(docId: ObjectId) {
  const { documents, chunks } = await collections();
  const doc = await documents.findOne({ _id: docId });
  if (!doc) return;
  await chunks.deleteMany({ docId });
  await deletePdf(doc.fileId);
  await documents.deleteOne({ _id: docId });
}
