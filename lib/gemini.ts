import { GoogleGenerativeAI, SchemaType, type Content } from "@google/generative-ai";

// "-latest" aliases always point at the current model, so the app doesn't break
// when Google retires a version (gemini-2.5-* stopped working for new keys in 2026).

/** Streams chat answers. Flash-Lite: ~1 s to first token on the free tier. */
export const ANSWER_MODEL = process.env.GEMINI_ANSWER_MODEL || "gemini-flash-lite-latest";
/** Small tasks: query rewriting and eval question generation. */
export const FAST_MODEL = process.env.GEMINI_FAST_MODEL || "gemini-flash-lite-latest";
/** Reads tables and charts at upload. Stronger but slower (20–70 s on the free tier); runs once per PDF. */
export const VISION_MODEL = process.env.GEMINI_VISION_MODEL || "gemini-flash-latest";

let client: GoogleGenerativeAI | undefined;
function gemini() {
  if (!client) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error("GEMINI_API_KEY is not set. Add it to .env.local");
    client = new GoogleGenerativeAI(key);
  }
  return client;
}

/** One-shot text completion. */
export async function complete(prompt: string, { model = FAST_MODEL, temperature = 0 } = {}): Promise<string> {
  const res = await gemini()
    .getGenerativeModel({ model, generationConfig: { temperature, maxOutputTokens: 512 } })
    .generateContent(prompt);
  return res.response.text().trim();
}

/** Streams the answer token by token. */
export async function* streamAnswer(
  systemInstruction: string,
  contents: Content[],
): AsyncGenerator<string> {
  const model = gemini().getGenerativeModel({
    model: ANSWER_MODEL,
    systemInstruction,
    generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
  });
  const result = await model.generateContentStream({ contents });
  for await (const chunk of result.stream) {
    const text = chunk.text();
    if (text) yield text;
  }
}

export interface VisualBlock {
  page: number;
  kind: "table" | "chart";
  markdown: string;
}

/**
 * Sends the whole PDF to Gemini once (at upload) and asks for every table and
 * chart as Markdown with its page number. Normal text extraction scrambles
 * tables and ignores charts; this makes them searchable.
 */
export async function extractVisuals(pdf: Buffer): Promise<VisualBlock[]> {
  // Inline requests are limited to ~20 MB; skip bigger files rather than fail the upload.
  if (pdf.length > 18 * 1024 * 1024) return [];

  const model = gemini().getGenerativeModel({
    model: VISION_MODEL,
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.ARRAY,
        items: {
          type: SchemaType.OBJECT,
          properties: {
            page: { type: SchemaType.INTEGER, description: "1-based page number" },
            kind: { type: SchemaType.STRING, format: "enum", enum: ["table", "chart"] },
            markdown: {
              type: SchemaType.STRING,
              description:
                "Tables: a Markdown table with a one-line title. Charts: title, axes, and every data point or trend as bullet points.",
            },
          },
          required: ["page", "kind", "markdown"],
        },
      },
    },
  });

  const res = await model.generateContent([
    { inlineData: { mimeType: "application/pdf", data: pdf.toString("base64") } },
    {
      text:
        "Find every data table and every chart/graph in this PDF. Convert each one into text " +
        "so it can be searched. Copy numbers exactly. Skip decorative images, logos and " +
        "layout-only tables. Return an empty array if there are none.",
    },
  ]);

  const parsed = JSON.parse(res.response.text()) as VisualBlock[];
  return parsed.filter((b) => b.markdown?.trim() && Number.isInteger(b.page) && b.page > 0);
}
