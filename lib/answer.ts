import type { Content } from "@google/generative-ai";
import { streamAnswer } from "./gemini";
import type { Candidate } from "./retrieval";
import type { ChatTurn } from "./agent/graph";
import type { Source } from "./types";

const MAX_SOURCE_CHARS = 2500;

export function toSources(top: Candidate[]): Source[] {
  return top.map((c, i) => ({
    n: i + 1,
    chunkId: c.chunkId,
    docId: c.docId,
    title: c.title,
    page: c.page,
    kind: c.kind,
    snippet: c.text.slice(0, 300),
    score: Number((c.rerank ?? c.rrf).toFixed(3)),
  }));
}

/**
 * Grounding prompt: the model may only use the numbered sources and must cite
 * them. This is the main defence against hallucination.
 */
function systemPrompt(top: Candidate[]): string {
  const sources = top
    .map(
      (c, i) =>
        `[${i + 1}] ${c.title} — page ${c.page}${c.kind !== "text" ? ` (${c.kind})` : ""}\n` +
        c.text.slice(0, MAX_SOURCE_CHARS),
    )
    .join("\n\n---\n\n");

  return `You are a document assistant. Answer the user's question using ONLY the sources below.

Rules:
- Cite every fact with its source number in square brackets, like [1] or [2][4].
- If the sources do not contain the answer, say "I couldn't find this in the selected documents." and suggest what to search for instead. Never use outside knowledge.
- If the user asks for a summary, overview or key points, summarize what the sources say.
- If the sources DO answer the question, just answer it. Don't add search suggestions or comments about the documents.
- Copy numbers, dates and names exactly as they appear in the sources.
- Be concise. Use short paragraphs or bullet points. Use Markdown tables when comparing figures.

Sources:
${sources || "(no sources found)"}`;
}

export function streamGroundedAnswer(question: string, history: ChatTurn[], top: Candidate[]) {
  const contents: Content[] = [
    ...history.slice(-6).map((t) => ({
      role: t.role === "user" ? "user" : "model",
      parts: [{ text: t.content }],
    })),
    { role: "user", parts: [{ text: question }] },
  ];
  return streamAnswer(systemPrompt(top), contents);
}
