import { currentUserId } from "@/lib/auth";
import { badRequest, unauthorized } from "@/lib/http";
import { ingestPdf, MAX_PDF_BYTES, type IngestProgress } from "@/lib/ingest";
import { MAX_PDF_MB } from "@/lib/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DOC_TYPE = /^[\w .-]{1,40}$/;

/**
 * POST multipart/form-data { file, docType?, visuals? }
 * Responds with a stream of JSON lines (one IngestProgress per line) so the
 * upload page can show live progress.
 */
export async function POST(req: Request) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return badRequest("No file uploaded");
  if (file.size > MAX_PDF_BYTES) return badRequest(`PDF must be ${MAX_PDF_MB} MB or smaller`);
  if (!file.name.toLowerCase().endsWith(".pdf")) return badRequest("Only PDF files are supported");

  const docTypeRaw = String(form.get("docType") || "general").trim();
  const docType = DOC_TYPE.test(docTypeRaw) ? docTypeRaw.toLowerCase() : "general";
  const visuals = form.get("visuals") !== "false";
  const buffer = Buffer.from(await file.arrayBuffer());
  const filename = file.name.replace(/[^\w .()-]/g, "_");

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (p: IngestProgress) => controller.enqueue(encoder.encode(JSON.stringify(p) + "\n"));
      try {
        await ingestPdf({ buffer, filename, ownerId: userId, docType, visuals, onProgress: send });
      } catch (err) {
        send({ stage: "error", message: (err as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" },
  });
}
