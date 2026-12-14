import { ObjectId } from "mongodb";
import { z } from "zod";
import { currentUserId } from "@/lib/auth";
import { collections } from "@/lib/mongo";
import { badRequest, notFound, parseObjectId, sseEvent, unauthorized } from "@/lib/http";
import { runRetrievalAgent, type ChatTurn } from "@/lib/agent/graph";
import { streamGroundedAnswer, toSources } from "@/lib/answer";
import type { ConversationRecord, MessageRecord, Source, StepEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Matches a citation like [2] in the answer text. */
const CITATION = /\[(\d+)\]/g;

/** Keeps only the sources the answer actually cites, so an off-topic or refused answer shows none. */
function citedSources(answer: string, sources: Source[]): Source[] {
  const cited = new Set([...answer.matchAll(CITATION)].map((m) => Number(m[1])));
  return sources.filter((s) => cited.has(s.n));
}

const Body = z.object({
  question: z.string().trim().min(1).max(2000),
  conversationId: z.string().optional(),
  filters: z
    .object({
      docIds: z.array(z.string()).max(100).optional(),
      docTypes: z.array(z.string().max(40)).max(20).optional(),
      uploadedAfter: z.iso.date().optional(),
      uploadedBefore: z.iso.date().optional(),
    })
    .default({}),
});

/**
 * POST { question, conversationId?, filters? }
 *
 * Responds with Server-Sent Events:
 *   conversation {id}           which conversation this belongs to
 *   step         {name,label,detail?,ms?}   live agent progress
 *   sources      Source[]       the 5 chunks the answer may cite
 *   token        "text"         the answer, piece by piece
 *   done         {totalMs}
 *   error        {message}
 */
export async function POST(req: Request) {
  const userId = await currentUserId();
  if (!userId) return unauthorized();

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid request");
  const { question, filters } = parsed.data;

  const { conversations, queryLogs } = await collections();

  // Load the existing conversation (owner-checked) or start a new one.
  let conv: ConversationRecord | null = null;
  if (parsed.data.conversationId) {
    const id = parseObjectId(parsed.data.conversationId);
    conv = id ? await conversations.findOne({ _id: id, ownerId: userId }) : null;
    if (!conv) return notFound();
  }
  const convId = conv?._id ?? new ObjectId();
  const history: ChatTurn[] = (conv?.messages ?? []).map((m) => ({ role: m.role, content: m.content }));

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (!req.signal.aborted) controller.enqueue(sseEvent(event, data));
      };
      const started = Date.now();
      const steps: StepEvent[] = [];

      try {
        send("conversation", { id: convId.toString() });

        // 1. Agent: rewrite → hybrid search → rerank → grade (→ retry).
        const state = await runRetrievalAgent({ question, history, userId, filters }, (step) => {
          if (step.ms !== undefined) steps.push(step);
          send("step", step);
        });

        // The model always gets the top chunks. Cross-encoder scores are not calibrated
        // across question types ("what is the name?" scored a resume at -10.7), so a fixed
        // cutoff threw away real answers. The grounding prompt decides instead.
        const evidence = state.top;
        const allSources = toSources(evidence);

        // 2. Stream the grounded answer token by token.
        send("step", { name: "generate", label: "Writing the answer" });
        const genStart = Date.now();
        let answer = "";
        for await (const token of streamGroundedAnswer(question, history, evidence)) {
          if (req.signal.aborted) break;
          answer += token;
          send("token", token);
        }
        const generateMs = Date.now() - genStart;

        // Show only what the answer cited (numbers stay the same, so [n] links still match).
        const sources = citedSources(answer, allSources);
        send("sources", sources);
        const generateStep = { name: "generate", label: "Writing the answer", ms: generateMs };
        steps.push(generateStep);
        send("step", generateStep);

        const totalMs = Date.now() - started;

        // 3. Save the turn and the timing of every step (feeds the dashboard).
        const now = new Date();
        const newMessages: MessageRecord[] = [
          { role: "user", content: question, createdAt: now },
          { role: "ai", content: answer, sources, steps, createdAt: now },
        ];
        await conversations.updateOne(
          { _id: convId, ownerId: userId },
          {
            $push: { messages: { $each: newMessages } },
            $set: { updatedAt: now, docIds: filters.docIds ?? [] },
            $setOnInsert: { title: question.slice(0, 80), createdAt: now },
          },
          { upsert: true },
        );
        await queryLogs.insertOne({
          ownerId: userId,
          question,
          stepsMs: { ...state.stepsMs, generate: generateMs },
          totalMs,
          retried: state.attempts > 0,
          topScore: state.top[0]?.rerank ?? 0,
          createdAt: now,
        });

        // Sent last, after saving, so the browser's history refresh sees this conversation.
        send("done", { totalMs });
      } catch (err) {
        console.error("[chat]", err);
        send("error", { message: friendlyError(err as Error) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

function friendlyError(err: Error): string {
  const msg = err.message || "";
  // Match the HTTP status Google puts in the message, not loose words: the
  // URL itself contains "generativelanguage", which matches /rate/.
  if (/\[402 /.test(msg) || /credits are depleted|billing/i.test(msg)) {
    return "The Gemini API key's Google project has billing problems (no credits). Use a free-tier key from a project without billing.";
  }
  if (/\[429 /.test(msg) || /RESOURCE_EXHAUSTED|quota exceeded/i.test(msg)) {
    return "The free Gemini quota is used up for now. Please try again in a minute.";
  }
  if (/\[(400|401|403) /.test(msg) || /API key not valid/i.test(msg)) {
    return "The Gemini API key is invalid or not allowed. Check GEMINI_API_KEY in .env.local.";
  }
  if (/index not found|PlanExecutor|\$vectorSearch|\$search/i.test(msg)) {
    return "Search indexes are missing or still building. Run `npm run setup:indexes` and wait a minute.";
  }
  return "Something went wrong while answering. Please try again.";
}
