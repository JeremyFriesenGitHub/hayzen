import { parentPort, workerData } from "node:worker_threads";
import { HayzenRpcError } from "@hayzen/contracts";
import { SqliteEngine } from "./sqlite-engine.js";

interface WorkerRequest {
  readonly id: number;
  readonly op: string;
  readonly args: unknown[];
}

const dataDir = (workerData as { dataDir: string }).dataDir;
const engine = new SqliteEngine(dataDir);

parentPort?.on("message", (msg: WorkerRequest) => {
  try {
    if (msg.op === "close") {
      engine.close();
      parentPort?.postMessage({ id: msg.id, ok: true, result: null });
      process.exit(0);
    }
    const fn = (engine as unknown as Record<string, (...a: unknown[]) => unknown>)[msg.op];
    if (typeof fn !== "function") {
      throw new HayzenRpcError("Internal", `Unknown SQLite worker op: ${msg.op}`);
    }
    const result = fn.apply(engine, msg.args);
    parentPort?.postMessage({ id: msg.id, ok: true, result });
  } catch (err) {
    if (err instanceof HayzenRpcError) {
      parentPort?.postMessage({ id: msg.id, ok: false, error: err.toJSON() });
    } else {
      parentPort?.postMessage({
        id: msg.id,
        ok: false,
        error: {
          code: "Internal",
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }
});
