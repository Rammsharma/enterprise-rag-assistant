import { ObjectId } from "mongodb";
import { Readable } from "node:stream";
import { pdfBucket } from "./mongo";

export async function savePdf(buffer: Buffer, filename: string, ownerId: string): Promise<ObjectId> {
  const bucket = await pdfBucket();
  const upload = bucket.openUploadStream(filename, {
    metadata: { ownerId, contentType: "application/pdf" },
  });
  await new Promise<void>((resolve, reject) => {
    Readable.from(buffer).pipe(upload).on("finish", () => resolve()).on("error", reject);
  });
  return upload.id as ObjectId;
}

/** Returns a web ReadableStream so a route handler can stream the file to the browser. */
export async function openPdfStream(fileId: ObjectId): Promise<ReadableStream<Uint8Array>> {
  const bucket = await pdfBucket();
  return Readable.toWeb(bucket.openDownloadStream(fileId)) as ReadableStream<Uint8Array>;
}

export async function deletePdf(fileId: ObjectId) {
  const bucket = await pdfBucket();
  await bucket.delete(fileId).catch(() => {
    /* already gone */
  });
}
