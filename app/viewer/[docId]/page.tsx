import { notFound } from "next/navigation";
import { Nav } from "@/components/Nav";
import { requireUser } from "@/lib/require-user";
import { collections } from "@/lib/mongo";
import { parseObjectId } from "@/lib/http";
import { SHARED_OWNER } from "@/lib/types";
import ViewerClient from "./ViewerClient";

export const dynamic = "force-dynamic";

export default async function ViewerPage({
  params,
  searchParams,
}: {
  params: Promise<{ docId: string }>;
  searchParams: Promise<{ page?: string; chunk?: string }>;
}) {
  const userId = await requireUser();
  const { docId } = await params;
  const { page, chunk } = await searchParams;

  const id = parseObjectId(docId);
  if (!id) notFound();
  const { documents } = await collections();
  const doc = await documents.findOne({ _id: id, ownerId: { $in: [userId, SHARED_OWNER] } });
  if (!doc) notFound();

  return (
    <div className="flex h-screen flex-col">
      <Nav />
      <ViewerClient
        docId={docId}
        title={doc.title}
        pageCount={doc.pageCount}
        initialPage={Math.max(1, Number(page) || 1)}
        chunkId={chunk}
      />
    </div>
  );
}
