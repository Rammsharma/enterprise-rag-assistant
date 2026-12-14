# Docker image for self-hosting (any machine or container platform with about 2 GB of RAM).
# Also runs anywhere Docker runs:  docker build -t rag . && docker run -p 7860:7860 --env-file .env.local rag

FROM node:20-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/copy-pdf-worker.mjs ./scripts/
RUN npm ci

FROM node:20-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    BUILD_STANDALONE=true
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build
# Download the embedding + reranker models now, so the first user request doesn't wait for them.
ENV MODEL_CACHE_DIR=/app/.cache/models
RUN npx tsx scripts/warm-models.ts

FROM node:20-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=7860 \
    HOSTNAME=0.0.0.0 \
    MODEL_CACHE_DIR=/app/.cache/models

COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/.cache ./.cache
# The ONNX runtime loads native binaries by path, which the standalone trace can miss: copy them whole.
COPY --from=build /app/node_modules/onnxruntime-node ./node_modules/onnxruntime-node
COPY --from=build /app/node_modules/onnxruntime-common ./node_modules/onnxruntime-common
COPY --from=build /app/node_modules/@huggingface/transformers ./node_modules/@huggingface/transformers
# Keep only the Linux binaries of the ONNX runtime (drops ~220 MB of macOS/Windows builds).
RUN rm -rf ./node_modules/onnxruntime-node/bin/napi-v*/darwin ./node_modules/onnxruntime-node/bin/napi-v*/win32

# Hugging Face Spaces runs containers as user 1000.
RUN chown -R 1000:1000 /app
USER 1000
EXPOSE 7860
CMD ["node", "server.js"]
