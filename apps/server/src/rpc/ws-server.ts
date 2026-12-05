import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  ConnectionProviderSchema,
  HayzenRpcError,
  PROTOCOL_VERSION,
  RPC_METHODS,
  RpcClientFrameSchema,
  type ConnectionProvider,
  type RpcMethodName,
  type RpcServerFrame,
} from "@hayzen/contracts";
import type { AiService, BrightspaceBridge, SemesterStore, SecretStore } from "../interfaces.js";
import { listUniversitySummaries } from "@hayzen/core";
import { syncUniversityAll } from "../connectors/university-sync.js";
import type { BrightspaceService } from "../brightspace/sync.js";
import { handleMcpHttpRequest } from "../mcp/mcp-http.js";
import { getMcpToolDescriptors } from "../tools/registry.js";
import { resolveBlobPath, serveBlobHttpRange } from "../materials/blob-store.js";
import { downloadBrightspaceMaterial, importLocalMaterial } from "../materials/service.js";

function safeEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export interface RpcServerDeps {
  readonly version: string;
  readonly dataDir?: string | undefined;
  readonly store: SemesterStore;
  readonly secrets: SecretStore;
  readonly brightspace: BrightspaceService;
  readonly bridge: BrightspaceBridge | null;
  readonly ai: AiService;
  readonly port?: number | undefined;
  readonly token?: string | undefined;
  readonly allowedOrigins?: ReadonlyArray<string> | undefined;
}

export interface StartedRpcServer {
  readonly port: number;
  readonly wsUrl: string;
  readonly httpUrl: string;
  readonly token: string;
  readonly close: () => Promise<void>;
}

const DEFAULT_ALLOWED_ORIGINS = [
  "app://hayzen",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

const MCP_TOKEN_KEY = "hayzen:mcp_token";

export async function startRpcServer(deps: RpcServerDeps): Promise<StartedRpcServer> {
  const token = deps.token ?? randomBytes(32).toString("hex");
  const allowedOrigins = new Set(deps.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS);

  const getOrCreateMcpToken = async (): Promise<string> => {
    const existing = await deps.secrets.get(MCP_TOKEN_KEY);
    if (existing) return existing;
    const fresh = `hzn_mcp_${randomBytes(24).toString("hex")}`;
    await deps.secrets.set(MCP_TOKEN_KEY, fresh);
    return fresh;
  };

  let boundPort = 0;

  const httpServer: Server = createHttpServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, protocolVersion: PROTOCOL_VERSION }));
      return;
    }
    if (url.pathname === "/mcp") {
      void handleMcpHttpRequest(req, res, {
        store: deps.store,
        getToken: getOrCreateMcpToken,
      }).catch((err) => {
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : "MCP error" }));
        }
      });
      return;
    }
    if (url.pathname.startsWith("/files/") && (req.method === "GET" || req.method === "HEAD")) {
      const presented = url.searchParams.get("token") ?? (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : "");
      if (!presented || !safeEquals(presented, token)) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      const sha256 = url.pathname.slice("/files/".length).trim();
      const blobPath = deps.dataDir ? resolveBlobPath(deps.dataDir, sha256) : null;
      if (!blobPath) {
        res.writeHead(404);
        res.end();
        return;
      }
      const origin = req.headers.origin;
      const corsOrigin = origin && allowedOrigins.has(origin) ? origin : undefined;
      void deps.store.getMaterialBySha256(sha256).then((mat) => {
        serveBlobHttpRange(req, res, blobPath, mat?.mimeType ?? "application/octet-stream", corsOrigin);
      }).catch(() => {
        if (!res.headersSent) { res.writeHead(500); res.end(); }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 28 * 1024 * 1024 });

  const isOriginAllowed = (req: IncomingMessage): boolean => {
    const origin = req.headers.origin;
    if (!origin) return true; // Non-browser local clients (e.g. unit tests) that already hold the launch token
    return allowedOrigins.has(origin);
  };

  httpServer.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/rpc") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!isOriginAllowed(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    const presented = url.searchParams.get("token") ?? "";
    if (!presented || !safeEquals(presented, token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  const sendFrame = (ws: WebSocket, frame: RpcServerFrame) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(frame));
    }
  };

  wss.on("connection", (ws) => {
    const activeStreams = new Map<string, () => void>();

    ws.on("close", () => {
      for (const cancel of activeStreams.values()) cancel();
      activeStreams.clear();
    });

    ws.on("message", async (raw) => {
      let json: unknown;
      try {
        json = JSON.parse(String(raw));
      } catch {
        return;
      }
      const parsedFrame = RpcClientFrameSchema.safeParse(json);
      if (!parsedFrame.success) return;

      const frame = parsedFrame.data;
      if (frame.type === "cancel") {
        const cancel = activeStreams.get(frame.id);
        if (cancel) {
          activeStreams.delete(frame.id);
          cancel();
        }
        return;
      }

      const methodName = frame.method as RpcMethodName;
      const def = RPC_METHODS[methodName];
      if (!def) {
        sendFrame(ws, {
          type: "response",
          id: frame.id,
          ok: false,
          error: { code: "NotFound", message: `Unknown RPC method: ${frame.method}` },
        });
        return;
      }

      const parsedInput = def.input.safeParse(frame.params ?? {});
      if (!parsedInput.success) {
        sendFrame(ws, {
          type: "response",
          id: frame.id,
          ok: false,
          error: {
            code: "Invalid",
            message: `Invalid params for ${methodName}`,
            details: parsedInput.error.issues,
          },
        });
        return;
      }

      const input = parsedInput.data as Record<string, unknown>;
      // Reuse `brightspace.connect` for per-platform sign-in without changing RPC_METHODS contracts:
      // if the caller supplies `platform: "brightspace" | "banner_sis" | "uachieve_audit"`, validate and forward it.
      if (
        methodName === "brightspace.connect" &&
        frame.params &&
        typeof frame.params === "object" &&
        "platform" in frame.params &&
        (frame.params as Record<string, unknown>).platform !== undefined
      ) {
        const parsedPlatform = ConnectionProviderSchema.safeParse(
          (frame.params as Record<string, unknown>).platform,
        );
        if (!parsedPlatform.success) {
          sendFrame(ws, {
            type: "response",
            id: frame.id,
            ok: false,
            error: {
              code: "Invalid",
              message: `Invalid platform for ${methodName}`,
              details: parsedPlatform.error.issues,
            },
          });
          return;
        }
        input.platform = parsedPlatform.data;
      }

      // ── Streaming Methods ──────────────────────────────────────────────────
      if (def.kind === "stream") {
        if (methodName === "semester.subscribe") {
          const unsub = deps.store.subscribe((event) => {
            sendFrame(ws, { type: "event", id: frame.id, event });
          });
          activeStreams.set(frame.id, () => {
            unsub();
            sendFrame(ws, { type: "stream-end", id: frame.id });
          });
          sendFrame(ws, { type: "response", id: frame.id, ok: true, result: { subscribed: true } });
          return;
        }

        if (methodName === "sync.progress") {
          const unsub = deps.brightspace.subscribeProgress((event) => {
            sendFrame(ws, { type: "event", id: frame.id, event });
          });
          activeStreams.set(frame.id, () => {
            unsub();
            sendFrame(ws, { type: "stream-end", id: frame.id });
          });
          sendFrame(ws, { type: "response", id: frame.id, ok: true, result: { subscribed: true } });
          return;
        }

        if (methodName === "annotations.subscribe") {
          const matFilter = input.materialId as string | undefined;
          const sinceSeq = typeof input.sinceSeq === "number" ? input.sinceSeq : undefined;
          const unsub = deps.store.subscribeAnnotations((op) => {
            if (matFilter && op.materialId !== matFilter) return;
            sendFrame(ws, { type: "event", id: frame.id, event: op });
          });
          activeStreams.set(frame.id, unsub);
          sendFrame(ws, { type: "response", id: frame.id, ok: true, result: { subscribed: true } });
          if (sinceSeq !== undefined) {
            const catchup = await deps.store.listAnnotationOps(sinceSeq, matFilter as never);
            for (const op of catchup) {
              sendFrame(ws, { type: "event", id: frame.id, event: op });
            }
          }
          return;
        }

        if (methodName === "chat.send") {
          const ac = new AbortController();
          activeStreams.set(frame.id, () => ac.abort());
          sendFrame(ws, { type: "response", id: frame.id, ok: true, result: { started: true } });
          try {
            const stream = deps.ai.streamChat(input as never, ac.signal);
            for await (const event of stream) {
              if (ac.signal.aborted) break;
              sendFrame(ws, { type: "event", id: frame.id, event });
            }
          } catch (err) {
            sendFrame(ws, {
              type: "event",
              id: frame.id,
              event: {
                type: "error",
                threadId: String(input.threadId ?? "unknown"),
                code: err instanceof HayzenRpcError ? err.code : "Internal",
                message: err instanceof Error ? err.message : "Chat failed.",
              },
            });
          } finally {
            activeStreams.delete(frame.id);
            sendFrame(ws, { type: "stream-end", id: frame.id });
          }
          return;
        }
      }

      // ── Unary Methods (thin dispatch over service methods) ────────────────
      try {
        const result = await dispatchUnary(methodName, input, {
          deps,
          boundPort,
          getOrCreateMcpToken,
        });
        sendFrame(ws, { type: "response", id: frame.id, ok: true, result });
      } catch (err) {
        if (err instanceof HayzenRpcError) {
          sendFrame(ws, { type: "response", id: frame.id, ok: false, error: err.toJSON() });
        } else {
          sendFrame(ws, {
            type: "response",
            id: frame.id,
            ok: false,
            error: {
              code: "Internal",
              message: err instanceof Error ? err.message : String(err),
            },
          });
        }
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(deps.port ?? 0, "127.0.0.1", () => {
      const addr = httpServer.address();
      boundPort = typeof addr === "object" && addr ? addr.port : 0;
      resolve();
    });
  });

  const httpUrl = `http://127.0.0.1:${boundPort}`;
  const wsUrl = `ws://127.0.0.1:${boundPort}/rpc`;

  return {
    port: boundPort,
    httpUrl,
    wsUrl,
    token,
    async close() {
      for (const client of wss.clients) client.close();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

async function dispatchUnary(
  method: RpcMethodName,
  input: Record<string, unknown>,
  ctx: {
    readonly deps: RpcServerDeps;
    readonly boundPort: number;
    readonly getOrCreateMcpToken: () => Promise<string>;
  },
): Promise<unknown> {
  const { store, secrets, brightspace, bridge, ai, version } = ctx.deps;

  switch (method) {
    case "server.hello":
      return {
        version,
        protocolVersion: PROTOCOL_VERSION,
        origin: await store.getOrigin(),
        capabilities: {
          embeddedBrowser: bridge !== null,
          safeStorage: secrets.isEncrypted,
          mcp: true,
        },
      };

    case "semester.get":
      return store.getSemester();

    case "course.update":
      return store.updateCourse(input as never);
    case "assessment.create":
      return store.createAssessment(input as never);
    case "assessment.update":
      return store.updateAssessment(input as never);

    case "task.create":
      return store.createTask(input as never);
    case "task.toggle":
      return store.toggleTask(input.id as never, input.done as boolean | undefined);
    case "task.delete":
      return { deleted: await store.deleteTask(input.id as never) };

    case "change.approve":
      return store.approveChange(input.id as never);
    case "change.dismiss":
      return store.dismissChange(input.id as never);
    case "change.undo":
      return store.undoChange(input.id as never);

    case "source.get": {
      const src = await store.getSource(input.id as never);
      if (!src) throw new HayzenRpcError("NotFound", `Source ${String(input.id)} not found.`);
      return src;
    }

    case "university.list":
      return listUniversitySummaries();
    case "university.syncAll":
      return syncUniversityAll({
        store,
        bridge,
        brightspace,
        universityId: input.universityId as never,
        onProgress: brightspace.emitProgress,
      });

    case "brightspace.status":
      return brightspace.status();
    case "brightspace.connect":
      return brightspace.connect(
        input.universityId as never,
        input.platform as ConnectionProvider | undefined,
      );
    case "brightspace.syncNow":
      return brightspace.syncNow(input.universityId as never);
    case "brightspace.disconnect":
      return brightspace.disconnect();

    case "demo.load":
      return store.loadDemo();
    case "demo.clear":
      return store.clearDemo();

    case "ai.providers.list":
      return ai.listProviders();
    case "ai.provider.save":
      return ai.saveProvider(input as never);
    case "ai.provider.test":
      return ai.testProvider(input.id as never);
    case "ai.provider.remove":
      return ai.removeProvider(input.id as never);
    case "ai.chatgpt.status":
      return ai.chatGptStatus();
    case "ai.chatgpt.signIn":
      return ai.chatGptSignIn();
    case "ai.chatgpt.signOut":
      return ai.chatGptSignOut();

    case "chat.threads.list":
      return store.listThreads();
    case "chat.thread.get": {
      const detail = await store.getThread(input.threadId as never);
      if (!detail) throw new HayzenRpcError("NotFound", `Thread ${String(input.threadId)} not found.`);
      return detail;
    }
    case "chat.cancel":
      return { cancelled: ai.cancelChat(input.threadId as never) };
    case "chat.thread.delete":
      return { deleted: await store.deleteThread(input.threadId as never) };

    case "settings.get":
      return store.getSettings();
    case "settings.update":
      return store.updateSettings(input as never);

    case "data.export":
      return {
        exportedAt: new Date().toISOString(),
        semester: await store.getSemester(),
        settings: await store.getSettings(),
      };
    case "data.wipeAll":
      await store.wipeAll();
      return { wiped: true };

    case "mcp.status": {
      const settings = await store.getSettings();
      const existingToken = await secrets.get(MCP_TOKEN_KEY);
      return {
        enabled: settings.mcpEnabled,
        ...(settings.mcpEnabled ? { endpointUrl: `http://127.0.0.1:${ctx.boundPort}/mcp` } : {}),
        hasToken: existingToken !== null,
        toolCount: getMcpToolDescriptors().length,
      };
    }
    case "mcp.setEnabled": {
      const enabled = Boolean(input.enabled);
      await store.updateSettings({ mcpEnabled: enabled });
      if (enabled) await ctx.getOrCreateMcpToken();
      return {
        enabled,
        ...(enabled ? { endpointUrl: `http://127.0.0.1:${ctx.boundPort}/mcp` } : {}),
        hasToken: (await secrets.get(MCP_TOKEN_KEY)) !== null,
        toolCount: getMcpToolDescriptors().length,
      };
    }
    case "mcp.revealConfig": {
      const token = await ctx.getOrCreateMcpToken();
      const endpointUrl = `http://127.0.0.1:${ctx.boundPort}/mcp`;
      const claudeDesktopConfig = JSON.stringify(
        {
          mcpServers: {
            hayzen: {
              url: endpointUrl,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      );
      return { endpointUrl, token, claudeDesktopConfig };
    }

    case "materials.list":
      return store.listMaterials(input.courseId as never);
    case "materials.get": {
      const mat = await store.getMaterial(input.id as never);
      if (!mat) throw new HayzenRpcError("NotFound", `Material ${String(input.id)} not found.`);
      return mat;
    }
    case "materials.import": {
      if (!ctx.deps.dataDir) throw new HayzenRpcError("Unavailable", "Blob storage directory not configured.");
      return importLocalMaterial(ctx.deps.dataDir, store, input as never);
    }
    case "materials.download": {
      if (!ctx.deps.dataDir) throw new HayzenRpcError("Unavailable", "Blob storage directory not configured.");
      const settings = await store.getSettings();
      return downloadBrightspaceMaterial(ctx.deps.dataDir, store, bridge, settings.universityId, input.id as never);
    }
    case "materials.readPages":
      return store.readMaterialPages(input.materialId as never, input.startPage as number | undefined, input.endPage as number | undefined);
    case "materials.search":
      return store.searchMaterials(input as never);
    case "materials.delete":
      return { deleted: await store.deleteMaterial(input.id as never) };

    case "annotations.list":
      return store.listAnnotations(input as never);
    case "annotations.upsert":
      return store.upsertAnnotation(input as never);
    case "annotations.delete":
      return store.deleteAnnotation(input.id as never, input.deviceId as string | undefined);

    case "flashcards.list":
      return store.listFlashcards(input as never);
    case "flashcards.create":
      return store.createFlashcards((input.cards as never) ?? []);
    case "flashcards.review":
      return store.reviewFlashcard(input.id as never, input.rating as never);
    case "flashcards.delete":
      return { deleted: await store.deleteFlashcard(input.id as never) };

    default:
      throw new HayzenRpcError("NotFound", `Unhandled RPC method: ${method}`);
  }
}
