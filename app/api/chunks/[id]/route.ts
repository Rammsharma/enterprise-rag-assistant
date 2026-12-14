import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth";
import { collections } from "@/lib/mongo";
import { notFound, parseObjectId, unauthorized } from "@/lib/http";
import { SHARED_OWNER } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Returns one chunk's text so the viewer can highlight it on the page. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const id = parseObjectId((await params).id);
  if (!id) return notFound();

  const { chunks } = await collections();
  const chunk = await chunks.findOne(
    { _id: id, ownerId: { $in: [userId, SHARED_OWNER] } },
    { projection: { embedding: 0 } },
  );
  if (!chunk) return notFound();

  return NextResponse.json({
    id: chunk._id.toString(),
    docId: chunk.docId.toString(),
    title: chunk.title,
    page: chunk.page,
    kind: chunk.kind,
    text: chunk.text,
  });
}
