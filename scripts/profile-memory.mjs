import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { Worker } from "node:worker_threads";

/**
 * Benchmarks Hayzen's cold-start latency, bundle sizes, and RSS memory footprint
 * using the real compiled SQLite worker (`apps/desktop/dist-electron/sqlite-worker.cjs`).
 * Run via: pnpm profile:memory
 */
const root = resolve(import.meta.dirname, "..");
const workerPath = join(root, "apps/desktop/dist-electron/sqlite-worker.cjs");
const mainPath = join(root, "apps/desktop/dist-electron/main.cjs");
const preloadPath = join(root, "apps/desktop/dist-electron/preload.cjs");

if (!existsSync(workerPath)) {
  console.error("Run `pnpm --filter @hayzen/desktop build` first.");
  process.exit(1);
}

const kb = (p) => (existsSync(p) ? `${(statSync(p).size / 1024).toFixed(1)} KB` : "missing");
console.log("Desktop bundle sizes:", {
  main: kb(mainPath),
  preload: kb(preloadPath),
  sqliteWorker: kb(workerPath),
});

const dir = mkdtempSync(join(tmpdir(), "hayzen-prof-"));
try {
  const t0 = performance.now();
  const worker = new Worker(workerPath, { workerData: { dataDir: dir } });
  const sem = await new Promise((resolvePromise, reject) => {
    worker.once("message", (msg) => {
      if (msg.ok) resolvePromise(msg.result);
      else reject(new Error(msg.error?.message ?? "worker error"));
    });
    worker.once("error", reject);
    worker.postMessage({ id: 1, op: "getSemester", args: [] });
  });
  const coldMs = Math.round(performance.now() - t0);
  const mem = process.memoryUsage();
  console.log("SQLite worker cold-start + Demo seed:", {
    courses: sem.courses.length,
    assessments: sem.assessments.length,
    coldStartMs: coldMs,
    hostRssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    hostHeapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
  });
  await new Promise((resolvePromise) => {
    worker.once("message", () => resolvePromise());
    worker.postMessage({ id: 2, op: "close", args: [] });
  });
  await worker.terminate();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
