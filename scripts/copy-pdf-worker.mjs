// Copies the pdf.js worker into public/ so the viewer can load it from /pdf.worker.min.js.
// Runs automatically after `npm install` (postinstall).
import { copyFileSync, mkdirSync, existsSync } from "node:fs";

const src = "node_modules/pdfjs-dist/build/pdf.worker.min.js";
if (existsSync(src)) {
  mkdirSync("public", { recursive: true });
  copyFileSync(src, "public/pdf.worker.min.js");
}
