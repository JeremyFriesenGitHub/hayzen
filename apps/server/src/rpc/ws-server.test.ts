import { afterEach, describe, expect, it } from "vitest";
import type { AnnotationOp } from "@hayzen/contracts";
import { cleanupTempDirs, connectRpc, startTestServer } from "../test-support.js";

afterEach(() => {
  cleanupTempDirs();
});

describe("loopback RPC frame handling", () => {
  it("answers NotFound for method names that only exist on Object.prototype", async () => {
    const server = await startTestServer();
    const client = await connectRpc(server.rpc.wsUrl, server.rpc.token);
    try {
      for (const method of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
        const res = await client.call(method);
        expect(res.ok).toBe(false);
        expect(res.ok ? null : res.error.code).toBe("NotFound");
      }
      // The socket still serves real methods afterwards.
      const hello = await client.call("server.hello", {});
      expect(hello.ok).toBe(true);
    } finally {
      client.close();
      await server.close();
    }
  });

  it("delivers annotation catch-up and concurrent live ops in strict seq order without duplicates", async () => {
    const server = await startTestServer();
    const origList = server.store.listAnnotationOps.bind(server.store);
    let releaseCatchup!: () => void;
    let catchupStarted!: () => void;
    const catchupStartedP = new Promise<void>((r) => {
      catchupStarted = r;
    });
    const catchupGate = new Promise<void>((r) => {
      releaseCatchup = r;
    });

    // Seed op 1 before subscribing
    const first = await server.store.upsertAnnotation({
      materialId: "mat_demo_bplustree" as never,
      pageNumber: 1,
      kind: "note",
      comment: "Op 1",
    });

    // Pause listAnnotationOps so a live op arrives mid-catchup
    (server.store as { listAnnotationOps: typeof server.store.listAnnotationOps }).listAnnotationOps = async (
      sinceSeq,
      materialId,
    ) => {
      catchupStarted();
      await catchupGate;
      return origList(sinceSeq, materialId);
    };

    const client = await connectRpc(server.rpc.wsUrl, server.rpc.token);
    try {
      const received: AnnotationOp[] = [];
      client.ws.on("message", (raw) => {
        const frame = JSON.parse(String(raw)) as { type?: string; event?: AnnotationOp };
        if (frame.type === "event" && frame.event && typeof frame.event.seq === "number") {
          received.push(frame.event);
        }
      });

      const subRes = await client.call("annotations.subscribe", {
        materialId: "mat_demo_bplustree",
        sinceSeq: first.op.seq - 1,
      });
      expect(subRes.ok).toBe(true);
      await catchupStartedP;

      // Trigger a live op while catchup is still awaiting SQLite
      const second = await server.store.upsertAnnotation({
        materialId: "mat_demo_bplustree" as never,
        pageNumber: 1,
        kind: "note",
        comment: "Op 2",
      });
      releaseCatchup();

      // Wait briefly for both ops to arrive
      const deadline = Date.now() + 2000;
      while (received.length < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }

      const seqs = received.map((op) => op.seq);
      expect(seqs).toEqual([first.op.seq, second.op.seq]);
    } finally {
      client.close();
      await server.close();
    }
  });

  it("handles listAnnotationOps rejection in annotations.subscribe without crashing the server", async () => {
    const server = await startTestServer();
    (server.store as { listAnnotationOps: typeof server.store.listAnnotationOps }).listAnnotationOps = async () => {
      throw new Error("Simulated SQLite read failure");
    };

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);

    const client = await connectRpc(server.rpc.wsUrl, server.rpc.token);
    try {
      let streamEnded = false;
      client.ws.on("message", (raw) => {
        const frame = JSON.parse(String(raw)) as { type?: string };
        if (frame.type === "stream-end") streamEnded = true;
      });

      const subRes = await client.call("annotations.subscribe", { sinceSeq: 0 });
      expect(subRes.ok).toBe(true);

      const deadline = Date.now() + 1000;
      while (!streamEnded && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(streamEnded).toBe(true);
      expect(unhandled).toEqual([]);

      const hello = await client.call("server.hello", {});
      expect(hello.ok).toBe(true);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      client.close();
      await server.close();
    }
  });
});
