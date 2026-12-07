import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";
import { createSqliteSemesterStore } from "./sqlite-store.js";

afterEach(() => {
  cleanupTempDirs();
});

describe("SQLite worker crash recovery", () => {
  it("respawns the worker thread after an unexpected exit and serves subsequent calls", async () => {
    const dir = makeTempDir();
    const flagPath = join(dir, "crashed-once.flag");
    const workerPath = join(dir, "mock-worker.cjs");
    writeFileSync(
      workerPath,
      `
const { parentPort } = require("node:worker_threads");
const { existsSync, writeFileSync } = require("node:fs");
const flagPath = ${JSON.stringify(flagPath)};
parentPort.on("message", (msg) => {
  if (msg.op === "close") {
    parentPort.postMessage({ id: msg.id, ok: true, result: null });
    parentPort.close();
    return;
  }
  if (msg.op === "getOrigin" && !existsSync(flagPath)) {
    writeFileSync(flagPath, "1");
    process.exit(1);
  }
  parentPort.postMessage({ id: msg.id, ok: true, result: "demo" });
});
`,
    );

    const store = createSqliteSemesterStore({ dataDir: dir, workerScriptPath: workerPath });
    try {
      await expect(store.getOrigin()).rejects.toThrow(/exited unexpectedly/i);
      // Next call should transparently respawn the worker instead of failing permanently.
      await expect(store.getOrigin()).resolves.toBe("demo");
    } finally {
      await store.close();
    }
  });
});
