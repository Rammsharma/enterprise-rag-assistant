/**
 * Creates every MongoDB index the app needs. Safe to run again.
 *
 *   npm run setup:indexes
 *
 * - chunks_vector: Atlas Vector Search (HNSW, cosine, 384 dims) + filter fields
 * - chunks_text:   Atlas Search (Lucene BM25, English analyzer) + filter fields
 * - normal B-tree indexes for listing documents, chats and logs
 */
import "./_env";
import type { Document } from "mongodb";
import { closeMongo, collections, getDb } from "../lib/mongo";
import { EMBEDDING_DIMS, TEXT_INDEX, VECTOR_INDEX } from "../lib/constants";
import { sleep } from "./_env";

const vectorDefinition = {
  fields: [
    { type: "vector", path: "embedding", numDimensions: EMBEDDING_DIMS, similarity: "cosine" },
    { type: "filter", path: "ownerId" },
    { type: "filter", path: "docId" },
    { type: "filter", path: "docType" },
    { type: "filter", path: "uploadedAt" },
  ],
};

const textDefinition = {
  mappings: {
    dynamic: false,
    fields: {
      text: { type: "string", analyzer: "lucene.english" },
      title: { type: "string", analyzer: "lucene.english" },
      ownerId: { type: "token" },
      docType: { type: "token" },
      docId: { type: "objectId" },
      uploadedAt: { type: "date" },
    },
  },
};

async function main() {
  const db = await getDb();
  const existingCollections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  if (!existingCollections.includes("chunks")) await db.createCollection("chunks");

  const { documents, chunks, conversations, queryLogs, evalRuns } = await collections();

  console.log("Creating regular indexes…");
  await Promise.all([
    documents.createIndex({ ownerId: 1, uploadedAt: -1 }),
    chunks.createIndex({ docId: 1 }),
    conversations.createIndex({ ownerId: 1, updatedAt: -1 }),
    queryLogs.createIndex({ createdAt: -1 }),
    evalRuns.createIndex({ createdAt: -1 }),
  ]);

  const existing = (await chunks.listSearchIndexes().toArray()) as Document[];
  const upsert = async (name: string, type: "vectorSearch" | "search", definition: Document) => {
    if (existing.some((i) => i.name === name)) {
      console.log(`Updating search index ${name}…`);
      await chunks.updateSearchIndex(name, definition);
    } else {
      console.log(`Creating search index ${name}…`);
      await chunks.createSearchIndex({ name, type, definition });
    }
  };
  await upsert(VECTOR_INDEX, "vectorSearch", vectorDefinition);
  await upsert(TEXT_INDEX, "search", textDefinition);

  console.log("Waiting for search indexes to become queryable (usually under a minute)…");
  for (let i = 0; i < 60; i++) {
    const indexes = (await chunks.listSearchIndexes().toArray()) as Document[];
    const ours = indexes.filter((x) => x.name === VECTOR_INDEX || x.name === TEXT_INDEX);
    const status = ours.map((x) => `${x.name}=${x.status}${x.queryable ? " ✓" : ""}`).join("  ");
    process.stdout.write(`\r  ${status}      `);
    if (ours.length === 2 && ours.every((x) => x.queryable)) {
      console.log("\nAll indexes ready.");
      return;
    }
    await sleep(5000);
  }
  console.log("\nIndexes are still building. They will finish on their own; check Atlas → Search.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeMongo);
