import type { NextConfig } from "next";

const projectRoot = process.cwd();

const nextConfig: NextConfig = {
  // Self-contained server build, only for the Docker image (Hugging Face Spaces).
  // Plain `npm start` needs the normal output.
  output: process.env.BUILD_STANDALONE === "true" ? "standalone" : undefined,
  // Pin the project root so a stray lockfile in a parent folder can't change it.
  outputFileTracingRoot: projectRoot,
  turbopack: { root: projectRoot },
  // Native / heavy Node packages are loaded from node_modules at runtime instead of
  // being bundled: ONNX runtime (local models), pdf-parse, and the MongoDB driver.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node", "pdf-parse", "mongodb"],
};

export default nextConfig;
