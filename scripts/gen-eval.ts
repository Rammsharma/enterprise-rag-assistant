/**
 * Builds the retrieval test set.
 *
 *   npm run eval:generate -- --n 80
 *
 * Picks random text chunks from the shared corpus and asks Gemini to write one
 * question that the chunk answers. The "gold" answer location is that chunk's
 * document + page. Output: eval/questions.json
 *
 * IMPORTANT: open the file and review it by hand. Delete vague questions
 * ("What does the document say?") and fix wrong ones, then set "reviewed": true.
 */
import "./_env";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { arg, flag, sleep } from "./_env";
import { closeMongo, collections } from "../lib/mongo";
import { complete } from "../lib/gemini";
import { SHARED_OWNER } from "../lib/types";

export interface EvalQuestion {
  id: number;
  question: string;
  docId: string;
  title: string;
  page: number;
  chunkId: string;
  reviewed: boolean;
}

const OUT = "eval/questions.json";

async function main() {
  const n = Number(arg("n") || 80);
  if (existsSync(OUT) && !flag("force")) {
    console.error(`${OUT} already exists. Use --force to overwrite (you'll lose your manual review).`);
    process.exit(1);
  }

  const { chunks } = await collections();
  // Oversample, because some chunks (tables of contents, legal boilerplate) get rejected.
  const sample = await chunks
    .aggregate<{ _id: unknown; docId: unknown; title: string; page: number; text: string }>([
      { $match: { ownerId: SHARED_OWNER, kind: "text" } },
      { $sample: { size: n * 2 } },
      { $project: { _id: 1, docId: 1, title: 1, page: 1, text: 1 } },
    ])
    .toArray();

  // At most 3 questions per document, so a few big PDFs don't dominate the test set.
  const perDoc = new Map<string, number>();
  const questions: EvalQuestion[] = [];

  for (const c of sample) {
    if (questions.length >= n) break;
    const docId = String(c.docId);
    if ((perDoc.get(docId) ?? 0) >= 3 || c.text.split(/\s+/).length < 60) continue;

    try {
      const q = await complete(
        `You are building a test set for a document search engine.\n` +
          `Write ONE specific question that is answered by the passage below.\n` +
          `- Use the wording a real user would type, not a copy of the passage.\n` +
          `- Mention the company/topic so the question makes sense on its own.\n` +
          `- If the passage is a table of contents, boilerplate, or has no clear fact, reply SKIP.\n\n` +
          `Document: ${c.title}\nPassage:\n${c.text.slice(0, 3000)}`,
        { temperature: 0.3 },
      );
      if (!q || q.toUpperCase().startsWith("SKIP")) continue;

      questions.push({
        id: questions.length + 1,
        question: q.replace(/^"|"$/g, ""),
        docId,
        title: c.title,
        page: c.page,
        chunkId: String(c._id),
        reviewed: false,
      });
      perDoc.set(docId, (perDoc.get(docId) ?? 0) + 1);
      console.log(`${questions.length}/${n}  ${q}`);
    } catch (err) {
      console.warn("Gemini error, waiting 30s:", (err as Error).message);
      await sleep(30000);
    }
    await sleep(4500); // stay under the free per-minute limit
  }

  await mkdir("eval", { recursive: true });
  await writeFile(OUT, JSON.stringify(questions, null, 2));
  console.log(`\nSaved ${questions.length} questions to ${OUT}. Review them by hand before running the eval.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeMongo);
