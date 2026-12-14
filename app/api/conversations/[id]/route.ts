import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth";
import { collections } from "@/lib/mongo";
import { notFound, parseObjectId, unauthorized } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const id = parseObjectId((await params).id);
  if (!id) return notFound();

  const { conversations } = await collections();
  const conv = await conversations.findOne({ _id: id, ownerId: userId });
  if (!conv) return notFound();

  return NextResponse.json({
    id: conv._id.toString(),
    title: conv.title,
    docIds: conv.docIds,
    messages: conv.messages,
  });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();
  const id = parseObjectId((await params).id);
  if (!id) return notFound();

  const { conversations } = await collections();
  const res = await conversations.deleteOne({ _id: id, ownerId: userId });
  return res.deletedCount ? NextResponse.json({ ok: true }) : notFound();
}
