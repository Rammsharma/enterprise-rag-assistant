import { currentUserId } from "@/lib/auth";
import { collections } from "@/lib/mongo";
import { openPdfStream } from "@/lib/gridfs";
import { notFound, parseObjectId, unauthorized } from "@/lib/http";
import { SHARED_OWNER } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Streams the PDF bytes from GridFS to the viewer. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const id = parseObjectId((await params).id);
  if (!id) return notFound();

  const { documents } = await collections();
  const doc = await documents.findOne({ _id: id, ownerId: { $in: [userId, SHARED_OWNER] } });
  if (!doc) return notFound();

  return new Response(await openPdfStream(doc.fileId), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(doc.sizeBytes),
      "Content-Disposition": `inline; filename="${encodeURIComponent(doc.title)}.pdf"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
