import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth";
import { collections } from "@/lib/mongo";
import { deleteDocument } from "@/lib/documents";
import { badRequest, notFound, parseObjectId, unauthorized } from "@/lib/http";
import { SHARED_OWNER } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lists every document the user can search: their own uploads plus the shared corpus. */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const { documents } = await collections();
  const docs = await documents
    .find({ ownerId: { $in: [userId, SHARED_OWNER] } })
    .sort({ uploadedAt: -1 })
    .project({ fileId: 0 })
    .toArray();

  return NextResponse.json({
    documents: docs.map((d) => ({
      id: d._id.toString(),
      title: d.title,
      docType: d.docType,
      pageCount: d.pageCount,
      chunkCount: d.chunkCount,
      tableCount: d.tableCount,
      sizeBytes: d.sizeBytes,
      status: d.status,
      error: d.error,
      uploadedAt: d.uploadedAt,
      shared: d.ownerId === SHARED_OWNER,
    })),
  });
}

/** DELETE /api/docs?id=… — only the owner can delete; the shared corpus is read-only. */
export async function DELETE(req: Request) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const id = parseObjectId(new URL(req.url).searchParams.get("id") ?? "");
  if (!id) return badRequest("Invalid id");

  const { documents } = await collections();
  const doc = await documents.findOne({ _id: id, ownerId: userId });
  if (!doc) return notFound();

  await deleteDocument(id);
  return NextResponse.json({ ok: true });
}
