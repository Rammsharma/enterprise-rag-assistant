import { NextResponse } from "next/server";
import { getMetrics } from "@/lib/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public: aggregate numbers only (counts, latency, eval scores), never document content. */
export async function GET() {
  return NextResponse.json(await getMetrics());
}
