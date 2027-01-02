/**
 * Shared Vitest helpers. Every test runs against a throwaway `mkdtempSync` directory —
 * never a real student's hayzen-data folder.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { Agent, request } from "node:https";
import type { LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import type { RpcServerFrame } from "@hayzen/contracts";
import type { AiService, SemesterStore } from "./interfaces.js";
import { createBrightspaceService } from "./brightspace/sync.js";
import { startRpcServer, type StartedRpcServer } from "./rpc/ws-server.js";
import { createDevFileSecretStore } from "./secrets/file-secret-store.js";
import { createSqliteSemesterStore } from "./store/sqlite-store.js";
import type { CompanionTlsConfig } from "./sync/companion-tls.js";

const tempDirs: string[] = [];

export function makeTempDir(prefix = "hayzen-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export function cleanupTempDirs(): void {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
}

export const stubAi: AiService = {
  listProviders: async () => [],
  saveProvider: async () => {
    throw new Error("not used");
  },
  testProvider: async () => ({ ok: true, message: "ok" }),
  removeProvider: async () => {
    throw new Error("not used");
  },
  chatGptStatus: async () => ({ signedIn: false, inProgress: false }),
  chatGptSignIn: async () => ({ signedIn: false, inProgress: false }),
  chatGptSignOut: async () => ({ signedIn: false, inProgress: false }),
  async *streamChat() {
    // noop
  },
  cancelChat: () => false,
  isAnswering: () => false,
};

export interface TestServer {
  readonly dir: string;
  readonly store: SemesterStore;
  readonly rpc: StartedRpcServer;
  readonly close: () => Promise<void>;
}

export async function startTestServer(
  options: {
    readonly companionAppDir?: string;
    readonly lanPort?: number;
    readonly companionTls?: CompanionTlsConfig;
  } = {},
): Promise<TestServer> {
  const dir = makeTempDir("hayzen-server-test-");
  const store = createSqliteSemesterStore({ dataDir: dir });
  const rpc = await startRpcServer({
    version: "2.0.0-test",
    dataDir: dir,
    store,
    secrets: createDevFileSecretStore(dir),
    brightspace: createBrightspaceService({ store, bridge: null }),
    bridge: null,
    ai: stubAi,
    companionAppDir: options.companionAppDir,
    lanPort: options.lanPort,
    companionTls: options.companionTls,
  });
  return {
    dir,
    store,
    rpc,
    async close() {
      await rpc.close();
      await store.close();
    },
  };
}

export interface RpcTestClient {
  readonly ws: WebSocket;
  readonly call: (
    method: string,
    params?: unknown,
  ) => Promise<Extract<RpcServerFrame, { type: "response" }>>;
  readonly events: Array<Extract<RpcServerFrame, { type: "event" }>>;
  readonly closed: Promise<number>;
  readonly close: () => void;
}

/** Makes a certificate for `hostname` under a throwaway directory. No test key is ever shipped. */
export function makeTestCertificate(hostname: string, days = 1) {
  const gitSsl = "C:/Program Files/Git/usr/bin/openssl.exe";
  const openssl = process.platform === "win32" && existsSync(gitSsl) ? gitSsl : "openssl";
  const dir = makeTempDir("hayzen-cert-test-");
  const certPath = join(dir, "cert.pem");
  const keyPath = join(dir, "key.pem");
  execFileSync(
    openssl,
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-subj",
      "/CN=fixture",
      "-addext",
      "basicConstraints=critical,CA:FALSE",
      "-addext",
      "subjectAltName=DNS:" + hostname,
      "-days",
      String(days),
      "-out",
      certPath,
      "-keyout",
      keyPath,
    ],
    { stdio: "pipe" },
  );
  return { certPath, keyPath };
}

/** Resolves every name to loopback, independently of DNS and proxy settings. */
export const loopbackLookup: LookupFunction = (_host, options, done) => {
  if (options.all) done(null, [{ address: "127.0.0.1", family: 4 }]);
  else done(null, "127.0.0.1", 4);
};

/** A companion listener on loopback with its own certificate, and a client that trusts only that. */
export function makeSecureLan() {
  const hostname = "tablet.hayzen.test";
  const { certPath, keyPath } = makeTestCertificate(hostname);
  const companionTls = { hostname, bindAddress: "127.0.0.1", certPath, keyPath };
  const agent = new Agent({ ca: readFileSync(certPath), lookup: loopbackLookup, keepAlive: false });
  return { companionTls, agent, origin: (port: number | null) => `https://${hostname}:${port}` };
}

/** GET, or POST when there is a body. */
export function httpsJson(
  target: string,
  agent: Agent,
  body?: unknown,
  token?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const url = new URL(target);
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        agent,
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          ...(body === undefined ? {} : { "content-type": "application/json", origin: url.origin }),
        },
      },
      (res) => {
        res.setEncoding("utf8");
        let json = "";
        res.on("data", (chunk) => (json += chunk));
        res.on("error", reject);
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(json) });
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(2_000, () => req.destroy(new Error("TLS fixture request timed out")));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

/** Opens an authenticated `/rpc` socket; rejects with the HTTP status when the upgrade is refused. */
export function connectRpc(
  wsUrl: string,
  token: string,
  origin?: string,
  agent?: Agent,
): Promise<RpcTestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`, {
      ...(origin ? { headers: { Origin: origin } } : {}),
      ...(agent ? { agent } : {}),
    });
    const waiting = new Map<
      string,
      (frame: Extract<RpcServerFrame, { type: "response" }>) => void
    >();
    const events: Array<Extract<RpcServerFrame, { type: "event" }>> = [];
    let nextId = 1;
    const closed = new Promise<number>((resolveClosed) =>
      ws.once("close", (code) => resolveClosed(code)),
    );
    ws.on("message", (data) => {
      const frame = JSON.parse(String(data)) as RpcServerFrame;
      if (frame.type === "response") {
        const resolveFrame = waiting.get(frame.id);
        if (typeof resolveFrame === "function") resolveFrame(frame);
      } else if (frame.type === "event") events.push(frame);
    });
    ws.once("unexpected-response", (_req, res) => reject(res.statusCode));
    ws.once("error", reject);
    ws.once("open", () =>
      resolve({
        ws,
        events,
        closed,
        close: () => ws.close(),
        call: (method, params = {}) =>
          new Promise((resolveCall) => {
            const id = String(nextId++);
            waiting.set(id, resolveCall);
            ws.send(JSON.stringify({ type: "request", id, method, params }));
          }),
      }),
    );
  });
}
