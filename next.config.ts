import type { NextConfig } from "next";

const projectRoot = process.cwd();

const ONNX_LINUX_FILES = [
  "node_modules/onnxruntime-node/package.json",
  "node_modules/onnxruntime-node/dist/**",
  // Its CommonJS build loads onnxruntime-common's CommonJS files, which the trace misses.
  "node_modules/onnxruntime-common/**",
  "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node",
  "node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1",
];

// sharp (image library the ML library imports at startup): its Linux binding and libvips core,
// which the bundler misses. "**/" covers both a hoisted and a nested install.
const SHARP_LINUX_FILES = [
  "node_modules/**/@img/sharp-linux-x64/**",
  "node_modules/**/@img/sharp-libvips-linux-x64/**",
];

const PDF_PARSE_FILES = [
  "node_modules/@napi-rs/canvas/**",
  "node_modules/@napi-rs/canvas-linux-x64-gnu/**",
  // pdf-parse runs pdfjs's worker in-process and imports it by path, so the trace misses it.
  "node_modules/pdf-parse/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
];

const nextConfig: NextConfig = {
  // Self-contained server build, only for the Docker image.
  // Plain `npm start` needs the normal output.
  output: process.env.BUILD_STANDALONE === "true" ? "standalone" : undefined,
  // Pin the project root so a stray lockfile in a parent folder can't change it.
  outputFileTracingRoot: projectRoot,
  turbopack: {
    root: projectRoot,
    // pdfjs-dist mentions the optional Node "canvas" package; it isn't installed on Vercel
    // (its native build fails there), and the browser viewer never uses it.
    resolveAlias: { canvas: "./lib/empty-module.cjs" },
  },
  // Native / heavy Node packages are loaded from node_modules at runtime instead of
  // being bundled: ONNX runtime (local models), pdf-parse, and the MongoDB driver.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node", "pdf-parse", "mongodb"],
  // The ML library loads the ONNX runtime in a way the bundler can't follow, so the routes
  // that run models (chat, upload) list its files explicitly. Vercel limits a function to
  // 250 MB, and the package ships binaries for every OS (~300 MB): only the Linux x64 ones
  // (~46 MB) are included, which is what Vercel runs on.
  outputFileTracingIncludes: {
    "/api/chat": [...ONNX_LINUX_FILES, ...SHARP_LINUX_FILES],
    // pdf-parse's PDF engine needs DOMMatrix, which @napi-rs/canvas provides in Node; it is
    // also loaded in a way the bundler can't follow.
    "/api/upload": [...ONNX_LINUX_FILES, ...SHARP_LINUX_FILES, ...PDF_PARSE_FILES],
  },
  // Locally cached models stay out of the bundle: on Vercel they download to /tmp on first use.
  outputFileTracingExcludes: {
    "*": ["node_modules/@huggingface/transformers/.cache/**"],
  },
};

export default nextConfig;
