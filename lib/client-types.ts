/** Shapes returned by the API routes, shared by the client components. */

export interface DocItem {
  id: string;
  title: string;
  docType: string;
  pageCount: number;
  chunkCount: number;
  tableCount: number;
  sizeBytes: number;
  status: "processing" | "ready" | "failed";
  error?: string;
  uploadedAt: string;
  shared: boolean;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
