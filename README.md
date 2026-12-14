# Enterprise RAG Assistant

Chat with a library of PDFs. Answers stream in token by token, show every step the agent takes, and cite the
exact page they came from, highlighted in the PDF. Retrieval quality and latency are measured and shown on a
public dashboard.

Runs entirely on free tiers: **MongoDB Atlas M0**, **Google Gemini API**, and **Vercel Hobby**.

## Features

- **Hybrid search**: Atlas Vector Search (semantic) + Atlas Search (BM25 keywords), fused with Reciprocal Rank Fusion
- **Cross-encoder reranking**: MiniLM rescores the top 30 candidates and keeps the best 5
- **Agentic retrieval (LangGraph.js)**: rewrites follow-up questions, grades the evidence, retries with a reformulated query when it's weak
- **Streaming answers (SSE)** with a live agent trace: *rewrite → search → rerank → grade → answer*
- **Clickable citations** that open the PDF at the cited page with the passage highlighted (pdf.js)
- **Multi-document questions** with filters by document, type, and upload date
- **Tables and charts are searchable**: Gemini vision converts them to text at upload
- **Evaluation**: Hit@5, P@1, MRR, recall and precision for 3 setups (ablation), plus p50/p95 latency per step
- **Auth.js** sign-in (Google, GitHub, or guest); every query is scoped to the user's own documents plus the shared library

## Architecture

```
 Browser ──► Next.js 16 (React UI + Node.js API routes) — on Vercel
               │  • bge-small-en-v1.5 embeddings + ms-marco MiniLM reranker (Transformers.js, local CPU)
               │  • LangGraph.js retrieval agent · Auth.js
               ├──► MongoDB Atlas M0
               │      GridFS (PDF files) · chunks + 384-d vectors
               │      Vector Search index (HNSW, cosine) · Atlas Search index (BM25, English analyzer)
               │      conversations · per-step latency logs · eval runs · users
               └──► Gemini API
                      gemini-flash-lite-latest: streamed answers, query rewriting (~0.7 s first token)
                      gemini-flash-latest: table/chart extraction at upload
```

**Question flow**

```
question ─► rewrite (if follow-up) ─► vector top-20 ┐
                                      BM25 top-20   ┴─► RRF ─► rerank 30→5 ─► grade ─┬─► stream answer + citations
                                           ▲                                       │
                                           └──────── reformulate (max 1 retry) ◄───┘ weak evidence
```

**Ingestion flow**

```
PDF ─► GridFS ─► text per page ─► chunks (~300 words ≈ 400 tokens, 50-word overlap, never across pages)
                └► Gemini vision: tables & charts → Markdown chunks
      ─► embed (bge-small, local) ─► MongoDB ─► indexed by Vector Search + Atlas Search
```

## Project structure

```
app/
  login/  upload/  chat/  viewer/[docId]/  dashboard/     pages
  api/chat          SSE endpoint: agent + streamed answer
  api/upload        ingestion with streamed progress
  api/docs, api/chunks, api/conversations, api/metrics, api/auth
lib/
  agent/graph.ts    LangGraph.js retrieval agent
  retrieval.ts      vector search, BM25, RRF, reranking
  ingest.ts         ingestion pipeline        chunker.ts  pdf.ts
  models.ts         local embedding + reranker models
  gemini.ts         answer streaming, vision extraction
  answer.ts         grounding prompt and sources
  metrics.ts        dashboard aggregates      auth.ts     mongo.ts  gridfs.ts
scripts/
  setup-indexes.ts  ingest-folder.ts  gen-eval.ts  run-eval.ts  warm-models.ts
```

## Run it locally

Requires Node.js 20.16+ (or 22.3+).

1. **Create the free services**
   - MongoDB Atlas: create a free **M0** cluster, a database user, and allow your IP under *Network Access*. Copy the connection string.
   - Gemini: create an API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
   - Optional: a Google or GitHub OAuth app (guest sign-in works without one).

2. **Configure**
   ```bash
   cp .env.example .env.local      # then fill in MONGODB_URI, GEMINI_API_KEY
   npx auth secret                 # writes AUTH_SECRET into .env.local
   npm install
   ```

3. **Create the indexes** (once)
   ```bash
   npm run setup:indexes
   ```

4. **Load a document library** (optional, for the shared corpus)
   ```bash
   # put PDFs in ./corpus, then:
   npm run ingest -- ./corpus --type report
   # add --no-visuals to skip Gemini table/chart extraction (faster, uses no Gemini quota)
   ```

5. **Start**
   ```bash
   npm run dev      # http://localhost:3000
   ```

## Evaluate retrieval

```bash
npm run eval:generate -- --n 80    # Gemini writes one question per random chunk → eval/questions.json
# Review eval/questions.json by hand: delete vague questions, fix wrong ones, set "reviewed": true
npm run eval                       # runs 3 setups, prints the table, saves it for /dashboard
```

A result counts as correct when it comes from the same document **and page** as the chunk the question was
written from. Setups compared: vector only · hybrid (vector + BM25) · hybrid + rerank.

## Deploy free on Vercel

1. Push this repository to GitHub, then on [vercel.com](https://vercel.com) choose **Add New → Project** and
   import it. The framework (Next.js) is detected automatically.
2. Add these **environment variables** before the first deploy:

   | Name | Value |
   |---|---|
   | `MONGODB_URI` | your Atlas connection string |
   | `MONGODB_DB` | `rag_assistant` |
   | `GEMINI_API_KEY` | your Gemini key |
   | `AUTH_SECRET` | a new random value: `openssl rand -base64 32` |
   | `ALLOW_GUEST` | `true` |
   | `NEXT_PUBLIC_MAX_PDF_MB` | `4` (Vercel rejects request bodies over 4.5 MB) |
   | `ONNXRUNTIME_NODE_INSTALL` | `skip` (don't download GPU libraries during install) |

   Optional: `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` / `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET`
   (OAuth callback: `https://<your-app>.vercel.app/api/auth/callback/google`).
3. In MongoDB Atlas *Network Access*, allow `0.0.0.0/0` (Vercel has no fixed IP); the database user's password protects it.

How the local models fit in a serverless function: `next.config.ts` includes only the Linux x64 ONNX runtime
binaries (about 46 MB, instead of about 300 MB for every OS), so each function is about 60 MB against Vercel's
250 MB limit. The models (about 60 MB) download to `/tmp` on a cold start, so the first question after a quiet
period takes a few seconds longer.

**Self-hosting instead:** the `Dockerfile` builds a standalone image that serves on port 7860:
`docker build -t rag . && docker run -p 7860:7860 --env-file .env.local rag`.

## Free-tier limits

| Service | Free limit | Effect here |
|---|---|---|
| MongoDB Atlas M0 | 512 MB storage, 3 search indexes | ~100 PDFs if they total under ~350 MB; uses 2 search indexes |
| Gemini API | per-minute and per-day request limits | bulk ingestion pauses between PDFs; answers show a friendly message if the quota runs out |
| Vercel Hobby | 2 GB memory, 300 s per request, 4.5 MB request body | PDFs up to 4 MB; cold start reloads the models |
