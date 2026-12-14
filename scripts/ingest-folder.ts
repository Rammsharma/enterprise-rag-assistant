/**
 * Bulk-ingests every PDF in a folder into the shared corpus (visible to all users).
 *
 *   npm run ingest -- ./corpus --type 10-k
 *   npm run ingest -- ./corpus --type research --no-visuals
 *
 * Options:
 *   --type <name>     document type used by the chat filters (default: general)
 *   --no-visuals      skip Gemini table/chart extraction (faster, no Gemini quota used)
 *   --owner <id>      owner id (default: "shared")
 *   --delay <ms>      pause between PDFs when visuals are on (default 7000, keeps under
 *                     the free Gemini per-minute limit)
 */
import "./_env";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { arg, flag, sleep } from "./_env";
import { closeMongo, collections } from "../lib/mongo";
import { ingestPdf } from "../lib/ingest";
import { SHARED_OWNER } from "../lib/types";

async function main() {
  const folder = process.argv[2];
  if (!folder || folder.startsWith("--")) {
    console.error("Usage: npm run ingest -- <folder> [--type name] [--no-visuals]");
    process.exit(1);
  }
  const docType = (arg("type") || "general").toLowerCase();
  const owner = arg("owner") || SHARED_OWNER;
  const visuals = !flag("no-visuals");
  const delay = Number(arg("delay") || 7000);

  const files = (await readdir(folder)).filter((f) => f.toLowerCase().endsWith(".pdf")).sort();
  console.log(`Found ${files.length} PDFs in ${folder} (type=${docType}, visuals=${visuals})`);

  const { documents } = await collections();
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  const started = Date.now();

  for (const [i, file] of files.entries()) {
    const title = file.replace(/\.pdf$/i, "");
    const prefix = `[${i + 1}/${files.length}] ${file}`;

    if (await documents.findOne({ ownerId: owner, title, status: "ready" })) {
      console.log(`${prefix} — already ingested, skipping`);
      skipped++;
      continue;
    }
    // Remove leftovers from an earlier failed attempt.
    await documents.deleteMany({ ownerId: owner, title, status: { $ne: "ready" } });

    try {
      const buffer = await readFile(path.join(folder, file));
      const t0 = Date.now();
      await ingestPdf({
        buffer,
        filename: file,
        ownerId: owner,
        docType,
        visuals,
        onProgress: (p) => {
          if (p.stage === "done") console.log(`${prefix} — ${p.message} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        },
      });
      ok++;
      if (visuals && i < files.length - 1) await sleep(delay);
    } catch (err) {
      console.error(`${prefix} — FAILED: ${(err as Error).message}`);
      failed++;
    }
  }

  const mins = ((Date.now() - started) / 60000).toFixed(1);
  console.log(`\nDone in ${mins} min: ${ok} ingested, ${skipped} skipped, ${failed} failed.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeMongo);
