import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/auth";
import { collections } from "@/lib/mongo";
import { unauthorized } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lists the user's conversations, newest first (without the messages). */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const { conversations } = await collections();
  const list = await conversations
    .find({ ownerId: userId })
    .sort({ updatedAt: -1 })
    .limit(50)
    .project({ title: 1, docIds: 1, updatedAt: 1 })
    .toArray();

  return NextResponse.json({
    conversations: list.map((c) => ({
      id: c._id.toString(),
      title: c.title,
      docIds: c.docIds,
      updatedAt: c.updatedAt,
    })),
  });
}
