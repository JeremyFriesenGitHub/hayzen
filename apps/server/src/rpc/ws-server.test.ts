import { afterEach, describe, expect, it } from "vitest";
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
});
