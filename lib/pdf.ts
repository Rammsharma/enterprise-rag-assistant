export interface PageText {
  page: number;
  text: string;
}

/**
 * Extracts text page by page. Keeping the page number is what makes citations
 * like "[report.pdf, p.12]" possible later.
 */
export async function extractPages(buffer: Buffer): Promise<{ pages: PageText[]; pageCount: number }> {
  // Loaded on first use: pdf-parse sets up a PDF engine (and a native canvas helper) when
  // imported, and routes that only list or delete documents shouldn't pay for, or fail on, that.
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const result = await parser.getText();
    const pages = result.pages
      .map((p) => ({ page: p.num, text: normalize(p.text) }))
      .filter((p) => p.text.length > 0);
    return { pages, pageCount: result.total };
  } finally {
    await parser.destroy();
  }
}

function normalize(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/-\n(\w)/g, "$1") // re-join words hyphenated across lines
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
