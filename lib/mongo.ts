import { MongoClient, GridFSBucket, type Db } from "mongodb";
import type {
  ChunkRecord,
  ConversationRecord,
  DocumentRecord,
  EvalRunRecord,
  QueryLogRecord,
} from "./types";

const DB_NAME = process.env.MONGODB_DB || "rag_assistant";

// In development Next.js reloads modules on every change. Keeping the client on
// globalThis stops each reload from opening a new connection pool.
const globalForMongo = globalThis as unknown as { _mongoClient?: Promise<MongoClient> };

export function getClient(): Promise<MongoClient> {
  if (!globalForMongo._mongoClient) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is not set. Add it to .env.local");
    globalForMongo._mongoClient = new MongoClient(uri, { appName: "rag-assistant" })
      .connect()
      .catch((err) => {
        // Don't cache a failed connection: the next request should try again
        // (e.g. after the IP is added to the Atlas access list).
        globalForMongo._mongoClient = undefined;
        throw err;
      });
  }
  return globalForMongo._mongoClient;
}

export async function getDb(): Promise<Db> {
  return (await getClient()).db(DB_NAME);
}

export async function collections() {
  const db = await getDb();
  return {
    documents: db.collection<DocumentRecord>("documents"),
    chunks: db.collection<ChunkRecord>("chunks"),
    conversations: db.collection<ConversationRecord>("conversations"),
    queryLogs: db.collection<QueryLogRecord>("query_logs"),
    evalRuns: db.collection<EvalRunRecord>("eval_runs"),
  };
}

/** GridFS stores PDFs in 255 KB pieces inside MongoDB (no S3 needed). */
export async function pdfBucket(): Promise<GridFSBucket> {
  return new GridFSBucket(await getDb(), { bucketName: "pdfs" });
}

export async function closeMongo() {
  if (globalForMongo._mongoClient) {
    await (await globalForMongo._mongoClient).close();
    globalForMongo._mongoClient = undefined;
  }
}
