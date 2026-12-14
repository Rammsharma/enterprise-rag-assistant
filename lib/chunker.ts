import type { PageText } from "./pdf";

export interface TextChunk {
  page: number;
  text: string;
}

/**
 * Splits page text into overlapping chunks.
 *
 * - Size is counted in words: ~300 words ≈ 400 tokens for English text. Both local
 *   models (bge-small and the MiniLM reranker) read at most 512 tokens and silently
 *   ignore the rest, so a bigger chunk would have an invisible tail.
 * - Chunks never cross a page boundary, so each chunk has exactly one page
 *   number for its citation.
 * - Splits happen at sentence ends, so a chunk never starts mid-sentence.
 * - The last ~50 words of a chunk are repeated at the start of the next one
 *   (overlap), so a fact cut at a boundary is still whole in one chunk.
 */
export function chunkPages(
  pages: PageText[],
  { maxWords = 300, overlapWords = 50, minWords = 15 } = {},
): TextChunk[] {
  const chunks: TextChunk[] = [];

  for (const { page, text } of pages) {
    const sentences = splitSentences(text);
    let current: string[] = [];
    let currentWords = 0;

    const flush = () => {
      const chunkText = current.join(" ").trim();
      if (wordCount(chunkText) >= minWords) chunks.push({ page, text: chunkText });
    };

    for (const sentence of sentences) {
      const words = wordCount(sentence);

      if (currentWords + words > maxWords && current.length > 0) {
        flush();
        // Start the next chunk with the tail of this one (the overlap).
        const tail: string[] = [];
        let tailWords = 0;
        for (let i = current.length - 1; i >= 0 && tailWords < overlapWords; i--) {
          tail.unshift(current[i]);
          tailWords += wordCount(current[i]);
        }
        current = tail;
        currentWords = tailWords;
      }

      // A single giant "sentence" (e.g. a table dump with no full stops) is hard-split.
      if (words > maxWords) {
        const parts = sentence.split(/\s+/);
        for (let i = 0; i < parts.length; i += maxWords - overlapWords) {
          chunks.push({ page, text: parts.slice(i, i + maxWords).join(" ") });
        }
        current = [];
        currentWords = 0;
        continue;
      }

      current.push(sentence);
      currentWords += words;
    }
    if (current.length > 0) flush();
  }

  return chunks;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\n{2,}/g, " \n\n ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])|\n\n/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
