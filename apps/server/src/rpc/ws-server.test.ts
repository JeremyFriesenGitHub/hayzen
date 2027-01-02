import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { MockLanguageModelV2, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AnnotationOp,
  ChatEvent,
  ChatMessage,
  CourseId,
  CourseMaterial,
  MaterialId,
  RpcInput,
} from "@hayzen/contracts";
import type { BrightspaceService } from "../brightspace/sync.js";
import { createAiService } from "../ai/service.js";
import { resolveBlobPath } from "../materials/blob-store.js";
import { pageTreeFixture } from "../materials/pdf-fixture.test-support.js";
import type { BrightspaceBridge } from "../interfaces.js";
import { createDevFileSecretStore } from "../secrets/file-secret-store.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import {
  cleanupTempDirs,
  connectRpc,
  httpsJson,
  makeSecureLan,
  makeTempDir,
  startTestServer,
  stubAi,
  type RpcTestClient,
} from "../test-support.js";
import { createBrightspaceService } from "../brightspace/sync.js";
import { createPairingService } from "../sync/pairing.js";
import { startRpcServer } from "./ws-server.js";

afterEach(() => {
  cleanupTempDirs();
});

interface ScriptedStep {
  readonly text?: ReadonlyArray<string>;
  readonly tool?: string;
  readonly input?: unknown;
  /** Never answers. It calls this when it starts, and ends when something stops it. */
  readonly silent?: () => void;
}

/** A server whose Ask runs the real AI service on a scripted model that streams slowly. */
async function startChatServer(
  script: (sourceId: string, assessmentId: string) => ReadonlyArray<ScriptedStep>,
) {
  const dir = makeTempDir("hayzen-chat-");
  const store = createSqliteSemesterStore({ dataDir: dir });
  const secrets = createDevFileSecretStore(dir);
  const semester = await store.getSemester();
  const steps = [...script(semester.sources[0]!.id, semester.assessments[0]!.id)];
  const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
  const ai = createAiService({
    store,
    secrets,
    modelFactory: async () =>
      new MockLanguageModelV2({
        doStream: async ({ abortSignal }) => {
          const { text = [], tool, input, silent } = steps.shift()!;
          if (silent)
            await new Promise((_, reject) => {
              abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason));
              silent();
            });
          return {
            stream: simulateReadableStream({
              chunkDelayInMs: text.length > 1 ? 50 : 0,
              chunks: [
                { type: "text-start" as const, id: "t1" },
                ...text.map((delta) => ({ type: "text-delta" as const, id: "t1", delta })),
                { type: "text-end" as const, id: "t1" },
                ...(tool
                  ? [
                      {
                        type: "tool-call" as const,
                        toolCallId: `tc${steps.length}`,
                        toolName: tool,
                        input: JSON.stringify(input),
                      },
                    ]
                  : []),
                {
                  type: "finish" as const,
                  finishReason: tool ? ("tool-calls" as const) : ("stop" as const),
                  usage,
                },
              ],
            }),
          };
        },
      }) as never,
  });
  await ai.saveProvider({ id: "anthropic", apiKey: "sk-test" });
  const rpc = await startRpcServer({
    version: "2.0.0-test",
    dataDir: dir,
    store,
    secrets,
    brightspace: createBrightspaceService({ store, bridge: null }),
    bridge: null,
    ai,
  });
  return {
    store,
    rpc,
    async close() {
      await rpc.close();
      await store.close();
    },
  };
}

const waitForText = (client: RpcTestClient) =>
  vi.waitFor(
    () =>
      expect(client.events.some((e) => (e.event as ChatEvent).type === "text-delta")).toBe(true),
    { timeout: 10_000 },
  );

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

  it("survives a malformed WebSocket frame instead of crashing on an unhandled socket error", async () => {
    const server = await startTestServer();
    const bad = await connectRpc(server.rpc.wsUrl, server.rpc.token);
    try {
      const raw = (bad.ws as unknown as { _socket: import("node:net").Socket })._socket;
      raw.write(Buffer.from([0x81, 0x02, 0x68, 0x69])); // unmasked client frame: a protocol error
      await bad.closed;
      const good = await connectRpc(server.rpc.wsUrl, server.rpc.token);
      expect((await good.call("server.hello", {})).ok).toBe(true);
      good.close();
    } finally {
      await server.close();
    }
  });

  it("stops dispatching a revoked device's frames even if it ignores the close handshake", async () => {
    const server = await startTestServer();
    const { rpc } = server;
    const desktop = { authorization: `Bearer ${rpc.token}` };
    try {
      const grant = (await (
        await fetch(`${rpc.httpUrl}/pair/grant`, { method: "POST", headers: desktop })
      ).json()) as { code: string };
      const paired = (await (
        await fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: grant.code, deviceName: "iPad", platform: "ipados" }),
        })
      ).json()) as { deviceId: string; deviceToken: string };
      const ipad = await connectRpc(rpc.wsUrl, paired.deviceToken);
      expect((await ipad.call("folders.list", {})).ok).toBe(true);

      const raw = (ipad.ws as unknown as { _socket: import("node:net").Socket })._socket;
      raw.pause(); // never reads the server's close frame, so the client stays OPEN and keeps sending
      expect(
        (
          await fetch(`${rpc.httpUrl}/devices/${paired.deviceId}`, {
            method: "DELETE",
            headers: desktop,
          })
        ).status,
      ).toBe(200);
      ipad.ws.send(
        JSON.stringify({
          type: "request",
          id: "late",
          method: "folders.save",
          params: { name: "after revoke" },
        }),
      );
      await new Promise((r) => setTimeout(r, 300));

      const admin = await connectRpc(rpc.wsUrl, rpc.token);
      const folders = await admin.call("folders.list", {});
      expect(folders.ok && (folders.result as Array<{ name: string }>).map((f) => f.name)).toEqual(
        [],
      );
      admin.close();
      raw.resume();
      await ipad.closed;
    } finally {
      await server.close();
    }
  });

  it("shuts down promptly while a paired device is connected over the LAN listener", async () => {
    const { companionTls, agent, origin } = makeSecureLan();
    const server = await startTestServer({ companionTls, lanPort: 0 });
    const { rpc } = server;
    const desktop = { authorization: `Bearer ${rpc.token}` };
    const json = { "content-type": "application/json" };
    const lan = (await (
      await fetch(`${rpc.httpUrl}/pair/lan`, {
        method: "POST",
        headers: { ...desktop, ...json },
        body: JSON.stringify({ enabled: true }),
      })
    ).json()) as { lanPort: number };
    const grant = (await (
      await fetch(`${rpc.httpUrl}/pair/grant`, { method: "POST", headers: desktop })
    ).json()) as { code: string };
    const lanBase = origin(lan.lanPort);
    const paired = await httpsJson(`${lanBase}/pair/redeem`, agent, {
      code: grant.code,
      deviceName: "iPad",
      platform: "ipados",
    });
    const ipad = await connectRpc(
      lanBase.replace("https:", "wss:") + "/rpc",
      String(paired.body.deviceToken),
      lanBase,
      agent,
    );
    expect((await ipad.call("server.hello", {})).ok).toBe(true);
    const closed = await Promise.race([
      server.close().then(() => "closed"),
      new Promise((r) => setTimeout(() => r("hung"), 5_000)),
    ]);
    expect(closed).toBe("closed");
    await ipad.closed;
  }, 15_000);

  it("does not expose any recording route to a paired tablet", async () => {
    const server = await startTestServer();
    const { rpc } = server;
    try {
      const grant = (await (
        await fetch(`${rpc.httpUrl}/pair/grant`, {
          method: "POST",
          headers: { authorization: `Bearer ${rpc.token}` },
        })
      ).json()) as { code: string };
      const paired = (await (
        await fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            code: grant.code,
            deviceName: "Synthetic iPad",
            platform: "ipados",
          }),
        })
      ).json()) as { deviceToken: string };
      const ipad = await connectRpc(rpc.wsUrl, paired.deviceToken);
      try {
        expect((await ipad.call("server.hello", {})).ok).toBe(true);
        for (const method of ["status", "save", "playback", "delete"]) {
          const response = await ipad.call(`lectureAudio.${method}`, {});
          expect(response.ok ? null : response.error.code).toBe("Unauthorized");
        }
      } finally {
        ipad.close();
      }
    } finally {
      await server.close();
    }
  });

  it("offers the research browser tool to desktop chats only, never to paired devices", async () => {
    const dir = makeTempDir("hayzen-browser-gate-");
    const store = createSqliteSemesterStore({ dataDir: dir });
    const seen: Array<boolean | undefined> = [];
    const rpc = await startRpcServer({
      version: "2.0.0-test",
      dataDir: dir,
      store,
      secrets: createDevFileSecretStore(dir),
      brightspace: {
        syncNow: async () => {
          throw new Error("not used");
        },
      } as unknown as BrightspaceService,
      bridge: null,
      ai: {
        ...stubAi,
        async *streamChat(_input, _signal, options) {
          seen.push(options?.browser);
          yield* [];
        },
      },
    });
    const desktop = { authorization: `Bearer ${rpc.token}` };
    try {
      const grant = (await (
        await fetch(`${rpc.httpUrl}/pair/grant`, { method: "POST", headers: desktop })
      ).json()) as { code: string };
      const paired = (await (
        await fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: grant.code, deviceName: "iPad", platform: "ipados" }),
        })
      ).json()) as { deviceToken: string };
      const ipad = await connectRpc(rpc.wsUrl, paired.deviceToken);
      const app = await connectRpc(rpc.wsUrl, rpc.token);
      expect((await ipad.call("chat.send", { prompt: "open a browser tab" })).ok).toBe(true);
      expect((await app.call("chat.send", { prompt: "open a browser tab" })).ok).toBe(true);
      const deadline = Date.now() + 1000;
      while (seen.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      expect(seen).toEqual([false, true]);
      ipad.close();
      app.close();
    } finally {
      await rpc.close();
      await store.close();
    }
  });

  it("tells the desktop when a paired device writes to a chat, and only the desktop", async () => {
    const { store, rpc, close } = await startChatServer(() => [{ text: ["Lab 4 is next."] }]);
    try {
      const { code } = (await (
        await fetch(`${rpc.httpUrl}/pair/grant`, {
          method: "POST",
          headers: { authorization: `Bearer ${rpc.token}` },
        })
      ).json()) as { code: string };
      const { deviceToken } = (await (
        await fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code, deviceName: "iPhone", platform: "ios" }),
        })
      ).json()) as { deviceToken: string };
      const app = await connectRpc(rpc.wsUrl, rpc.token);
      const phone = await connectRpc(rpc.wsUrl, deviceToken);
      expect((await app.call("chat.threads.subscribe")).ok).toBe(true);
      expect(await phone.call("chat.threads.subscribe")).toMatchObject({
        error: { code: "Unauthorized" },
      });

      await phone.call("chat.send", { prompt: "What is next?" });
      await vi.waitFor(() => expect(phone.events.at(-1)?.event).toMatchObject({ type: "done" }), {
        timeout: 5000,
      });
      const { id } = (await store.listThreads())[0]!;
      // The new chat, the question, the answer, and the end of the turn.
      await vi.waitFor(() =>
        expect(app.events.map((e) => e.event)).toEqual(Array(4).fill({ threadId: id })),
      );
      expect(await app.call("chat.thread.get", { threadId: id })).toMatchObject({
        result: {
          answering: false,
          messages: [{ content: "What is next?" }, { content: "Lab 4 is next." }],
        },
      });
      phone.close();
      app.close();
    } finally {
      await close();
    }
  });

  it("lets a paired device read and continue the desktop's chats only while the student shares them", async () => {
    const { store, rpc, close } = await startChatServer(() => [
      { text: ["On the laptop."] },
      { text: ["From the phone."] },
      { text: ["Continued."] },
      { text: ["Too late."] },
      { text: ["Still the phone's."] },
    ]);
    try {
      const { code } = (await (
        await fetch(`${rpc.httpUrl}/pair/grant`, {
          method: "POST",
          headers: { authorization: `Bearer ${rpc.token}` },
        })
      ).json()) as { code: string };
      const { deviceToken } = (await (
        await fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code, deviceName: "iPhone", platform: "ios" }),
        })
      ).json()) as { deviceToken: string };
      const app = await connectRpc(rpc.wsUrl, rpc.token);
      const answered = (client: RpcTestClient, threadId: unknown = expect.any(String)) =>
        vi.waitFor(
          () => expect(client.events.at(-1)?.event).toMatchObject({ type: "done", threadId }),
          { timeout: 5000 },
        );
      // A provider other than the default.
      await app.call("ai.provider.save", { id: "ollama", enabled: true });
      await app.call("chat.send", { prompt: "Laptop chat", providerId: "ollama" });
      await answered(app);
      const { id, messages } = (await store.getThread((await store.listThreads())[0]!.id))!;
      const refuses = async (client: RpcTestClient, calls: [string, object][]) => {
        for (const [method, params] of calls)
          expect(await client.call(method, params), method).toMatchObject({
            error: { code: "Unauthorized" },
          });
      };
      const reading: [string, object][] = [
        ["chat.threads.list", {}],
        ["chat.thread.get", { threadId: id }],
        ["chat.threads.subscribe", {}],
        ["chat.send", { threadId: id, prompt: "Go on" }],
        ["chat.cancel", { threadId: id }],
      ];

      let phone = await connectRpc(rpc.wsUrl, deviceToken);
      await refuses(phone, reading);
      await phone.call("chat.send", { prompt: "Started on the phone" });
      await answered(phone);
      const own = (await store.listThreads()).find((t) => t.id !== id)!.id;

      expect((await app.call("settings.update", { shareChats: true })).ok).toBe(true);
      expect(await phone.closed).toBe(4000);
      phone = await connectRpc(rpc.wsUrl, deviceToken);
      const list = await phone.call("chat.threads.list");
      expect(list.ok && (list.result as { id: string }[]).map((t) => t.id).sort()).toEqual(
        [id, own].sort(),
      );
      // Editing history and choosing the provider stay on the desktop.
      const notIts = { replaceFromMessageId: messages[0]!.id, providerId: "anthropic" };
      await phone.call("chat.send", { threadId: id, prompt: "Go on", ...notIts });
      await answered(phone, id);
      // Stop right behind Ask gets there while the setting is being read.
      const ask = { method: "chat.send", params: { threadId: id, prompt: "Never mind" } };
      phone.ws.send(JSON.stringify({ type: "request", id: "ask", ...ask }));
      phone.ws.send(JSON.stringify({ type: "cancel", id: "ask" }));
      await vi.waitFor(async () =>
        expect(await phone.call("chat.thread.get", { threadId: id })).toMatchObject({
          result: {
            answering: false,
            messages: [
              { content: "Laptop chat" },
              { content: "On the laptop." },
              { content: "Go on" },
              { content: "Continued.", providerId: "ollama" },
              { content: "Never mind" },
            ],
          },
        }),
      );
      await refuses(phone, [
        ["chat.thread.rename", { threadId: id, title: "Mine" }],
        ["chat.thread.pin", { threadId: id, pinned: true }],
        ["chat.thread.delete", { threadId: id }],
        ["settings.update", { shareChats: true }],
      ]);

      expect((await app.call("settings.update", { shareChats: false })).ok).toBe(true);
      expect(await phone.closed).toBe(4000);
      phone = await connectRpc(rpc.wsUrl, deviceToken);
      // Having continued a shared chat does not make it the phone's own.
      await refuses(phone, reading);
      await phone.call("chat.send", { threadId: own, prompt: "Still mine" });
      await answered(phone, own);
      expect((await phone.call("chat.cancel", { threadId: own })).ok).toBe(true);
      phone.close();
      app.close();
    } finally {
      await close();
    }
  });

  it("keeps what a phone sent right before it disconnected", async () => {
    const quiz = {
      type: "quiz",
      title: "Sums",
      questions: [{ skill: "+", prompt: "1+1", answer: "2" }],
    };
    const { store, rpc, close } = await startChatServer(() => [
      { text: ["```study\n" + JSON.stringify(quiz) + "\n```"] },
      { text: Array.from({ length: 20 }, () => "For nobody. ") },
    ]);
    try {
      const { code } = (await (
        await fetch(`${rpc.httpUrl}/pair/grant`, {
          method: "POST",
          headers: { authorization: `Bearer ${rpc.token}` },
        })
      ).json()) as { code: string };
      const { deviceToken } = (await (
        await fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code, deviceName: "iPhone", platform: "ios" }),
        })
      ).json()) as { deviceToken: string };
      const phone = await connectRpc(rpc.wsUrl, deviceToken);
      await phone.call("chat.send", { prompt: "Quiz me" });
      await vi.waitFor(() => expect(phone.events.at(-1)?.event).toMatchObject({ type: "done" }));
      const { threadId, message } = phone.events.at(-1)!.event as Extract<
        ChatEvent,
        { type: "done" }
      >;
      // Slow enough that the phone is gone before the server knows whether chats are shared.
      const { getSettings } = store;
      vi.spyOn(store, "getSettings").mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 50));
        return getSettings();
      });
      const answer = { threadId, messageId: message.id, block: 0, item: 0, value: "2" };
      const send = (id: string, method: string, params: object) =>
        phone.ws.send(JSON.stringify({ type: "request", id, method, params }));
      send("answer", "study.record", answer);
      send("ask", "chat.send", { threadId, prompt: "And then?" });
      phone.close();
      await vi.waitFor(async () =>
        expect((await store.getThread(threadId))!.messages).toHaveLength(3),
      );
      await new Promise((r) => setTimeout(r, 100));
      // As if it had left a moment later: both are saved, and the AI writes no answer.
      const app = await connectRpc(rpc.wsUrl, rpc.token);
      expect(await app.call("chat.thread.get", { threadId })).toMatchObject({
        result: {
          answering: false,
          messages: [
            { content: "Quiz me" },
            { study: { records: [{ correct: true }] } },
            { content: "And then?" },
          ],
        },
      });
      app.close();
    } finally {
      await close();
    }
  });

  it("keeps a half answer above the question that cut it off", async () => {
    const { store, rpc, close } = await startChatServer(() => [
      { text: Array.from({ length: 20 }, () => "Half ") },
      { text: ["Second answer."] },
    ]);
    try {
      const client = await connectRpc(rpc.wsUrl, rpc.token);
      await client.call("chat.send", { prompt: "First" });
      await waitForText(client);
      const { id } = (await store.listThreads())[0]!;
      await client.call("chat.send", { threadId: id, prompt: "Second" });
      await vi.waitFor(
        async () =>
          expect((await store.getThread(id))!.messages).toMatchObject([
            { content: "First" },
            { stopped: true },
            { content: "Second" },
            { content: "Second answer." },
          ]),
        { timeout: 3000 },
      );
      const { messages } = (await store.getThread(id))!;
      // The chat keeps its place in the list, though the half answer was saved last.
      expect((await store.listThreads())[0]!.updatedAt >= messages.at(-1)!.createdAt).toBe(true);
      client.close();
    } finally {
      await close();
    }
  });

  describe("with two screens in one chat", () => {
    const connect = async (rpc: { wsUrl: string; token: string }) => {
      const client = await connectRpc(rpc.wsUrl, rpc.token);
      return Object.assign(client, {
        /** Sends a question, or an edit of `replaceFromMessageId`. */
        ask: async (params: RpcInput<"chat.send">) => {
          client.events.length = 0;
          expect((await client.call("chat.send", params)).ok).toBe(true);
        },
        done: () =>
          vi.waitFor(() => expect(client.events.at(-1)?.event).toMatchObject({ type: "done" }), {
            timeout: 4000,
          }),
      });
    };
    type Screen = Awaited<ReturnType<typeof connect>>;
    type Store = Awaited<ReturnType<typeof startChatServer>>["store"];
    /** `messages` reads the newest chat as it is saved. */
    const twoScreens = async (
      steps: ScriptedStep[],
      test: (
        laptop: Screen,
        phone: Screen,
        messages: () => Promise<ReadonlyArray<ChatMessage>>,
        store: Store,
      ) => Promise<void>,
    ) => {
      const { store, rpc, close } = await startChatServer(() => steps);
      const laptop = await connect(rpc);
      const phone = await connect(rpc);
      const messages = async () => {
        const newest = (await store.listThreads())[0];
        return (newest && (await store.getThread(newest.id))?.messages) ?? [];
      };
      try {
        await test(laptop, phone, messages, store);
      } finally {
        laptop.close();
        phone.close();
        await close();
      }
    };
    const texts = (...contents: string[]) => contents.map((content) => ({ content }));

    it("keeps a question that cuts off an answer being redone", () => {
      const slow = Array.from({ length: 20 }, () => "Half ");
      const steps = [{ text: ["Old."] }, { text: slow }, { text: ["For the phone."] }];
      return twoScreens(steps, async (laptop, phone, messages) => {
        await laptop.ask({ prompt: "First" });
        await laptop.done();
        const [{ id, threadId }] = (await messages()) as [ChatMessage];
        await laptop.ask({ threadId, prompt: "First, again", replaceFromMessageId: id });
        await waitForText(laptop);
        await phone.ask({ threadId, prompt: "From the phone" });
        await Promise.all([laptop.done(), phone.done()]);
        expect(await messages()).toMatchObject([
          { content: "First, again" },
          { stopped: true },
          ...texts("From the phone", "For the phone."),
        ]);
      });
    });

    it("keeps what was asked after an edit was started", () => {
      const steps = [{ text: ["Old."] }, { text: ["For the phone."] }, { text: ["New."] }];
      return twoScreens(steps, async (laptop, phone, messages) => {
        await laptop.ask({ prompt: "First" });
        await laptop.done();
        const [{ id, threadId }] = (await messages()) as [ChatMessage];
        await phone.ask({ threadId, prompt: "From the phone" });
        await phone.done();
        await laptop.ask({ threadId, prompt: "First, edited", replaceFromMessageId: id });
        await laptop.done();
        expect(await messages()).toMatchObject(
          texts("From the phone", "For the phone.", "First, edited", "New."),
        );
      });
    });

    it.each(["asks in it", "edits its question"])(
      "keeps a new chat when the other screen %s before its first word",
      (how) => {
        const edits = how === "edits its question";
        const started = vi.fn();
        const steps = [{ silent: started }, { text: ["For the laptop."] }];
        return twoScreens(steps, async (laptop, phone, messages) => {
          await phone.ask({ prompt: "First" });
          await vi.waitFor(() => expect(started).toHaveBeenCalled());
          const [{ id, threadId }] = (await messages()) as [ChatMessage];
          await laptop.ask({
            threadId,
            prompt: "From the laptop",
            ...(edits ? { replaceFromMessageId: id } : {}),
          });
          await laptop.done();
          expect(await messages()).toMatchObject(
            texts(...(edits ? [] : ["First"]), "From the laptop", "For the laptop."),
          );
          // The phone still knows which chat it opened.
          expect(phone.events.at(-1)?.event).toMatchObject({ code: "Cancelled", threadId });
        });
      },
    );

    it("keeps an answer below its question when it ends just as another one is saved", () => {
      const steps = [{ text: ["For the ", "laptop."] }, { text: ["For the phone."] }];
      return twoScreens(steps, async (laptop, phone, messages, store) => {
        const { appendMessage } = store;
        vi.spyOn(store, "appendMessage").mockImplementation(async (message) => {
          const saved = await appendMessage(message);
          if (message.content === "From the phone") await laptop.done();
          return saved;
        });
        await laptop.ask({ prompt: "First" });
        await waitForText(laptop);
        const [{ threadId }] = (await messages()) as [ChatMessage];
        await phone.ask({ threadId, prompt: "From the phone" });
        await phone.done();
        expect(await messages()).toMatchObject(
          texts("First", "For the laptop.", "From the phone", "For the phone."),
        );
      });
    });
  });

  it("saves the cited part of an answer when the connection drops mid-stream", async () => {
    const { store, rpc, close } = await startChatServer((sourceId) => [
      { tool: "get_source", input: { sourceId } },
      { text: [`Friday [S:${sourceId}].`, ...Array.from({ length: 20 }, () => " And")] },
    ]);
    try {
      const sourceId = (await store.getSemester()).sources[0]!.id;
      const client = await connectRpc(rpc.wsUrl, rpc.token);
      await client.call("chat.send", { prompt: "When is it due?" });
      await waitForText(client);
      client.ws.terminate();
      const threadId = (await store.listThreads())[0]!.id;
      await vi.waitFor(
        async () =>
          expect((await store.getThread(threadId))!.messages).toMatchObject([
            { role: "user" },
            { role: "assistant", stopped: true, verifiedSourceIds: [sourceId] },
          ]),
        { timeout: 3000 },
      );
    } finally {
      await close();
    }
  });

  it("stops a running chat on wipe, so it can't propose a change into the emptied workspace", async () => {
    const { store, rpc, close } = await startChatServer((_sourceId, assessmentId) => [
      { tool: "get_today", input: {} },
      {
        text: Array.from({ length: 10 }, () => "Looking "),
        tool: "tool_call",
        input: {
          name: "propose_change",
          arguments: { assessmentId, field: "notes", newNotes: "Bring notes", reason: "Asked" },
        },
      },
      { text: ["Done."] },
    ]);
    try {
      const client = await connectRpc(rpc.wsUrl, rpc.token);
      await client.call("chat.send", { prompt: "Add a note to my assignment" });
      await waitForText(client);
      expect((await client.call("data.wipeAll", { confirm: "DELETE_MY_DATA" })).ok).toBe(true);
      await vi.waitFor(
        () =>
          expect(
            client.events.some((e) => /^(done|error)$/.test((e.event as ChatEvent).type)),
          ).toBe(true),
        { timeout: 3000 },
      );
      expect((await store.getSemester()).changes).toEqual([]);
      client.close();
    } finally {
      await close();
    }
  });

  it("doesn't leave a demo change in the real semester when the demo is cleared mid-answer", async () => {
    const { store, rpc, close } = await startChatServer((_sourceId, assessmentId) => [
      { tool: "get_today", input: {} },
      {
        text: Array.from({ length: 10 }, () => "Looking "),
        tool: "tool_call",
        input: {
          name: "propose_change",
          arguments: { assessmentId, field: "notes", newNotes: "Bring notes", reason: "Asked" },
        },
      },
      { text: ["Done."] },
    ]);
    try {
      const client = await connectRpc(rpc.wsUrl, rpc.token);
      await client.call("chat.send", { prompt: "Add a note to my assignment" });
      await waitForText(client);
      expect((await client.call("demo.clear")).ok).toBe(true);
      await vi.waitFor(
        () =>
          expect(
            client.events.some((e) => /^(done|error)$/.test((e.event as ChatEvent).type)),
          ).toBe(true),
        { timeout: 10_000 },
      );
      expect(await store.getSemester()).toMatchObject({ origin: "real", changes: [] });
      client.close();
    } finally {
      await close();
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
    (
      server.store as { listAnnotationOps: typeof server.store.listAnnotationOps }
    ).listAnnotationOps = async (sinceSeq, materialId) => {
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

  it("catches a device up on every op it missed, however many there are", async () => {
    const server = await startTestServer();
    const client = await connectRpc(server.rpc.wsUrl, server.rpc.token);
    try {
      const seqs: number[] = [];
      for (let i = 0; i < 510; i++) {
        const { op } = await server.store.upsertAnnotation({
          materialId: "mat_demo_bplustree" as never,
          pageNumber: 1,
          kind: "note",
          comment: `Note ${i}`,
        });
        seqs.push(op.seq);
      }
      await client.call("annotations.subscribe", { sinceSeq: seqs[0]! - 1 });
      await vi.waitFor(() =>
        expect(client.events.map((e) => (e.event as AnnotationOp).seq)).toEqual(seqs),
      );
    } finally {
      client.close();
      await server.close();
    }
  });

  it("keeps a real file when the same file is deleted from the demo", async () => {
    const server = await startTestServer();
    const client = await connectRpc(server.rpc.wsUrl, server.rpc.token);
    try {
      const file = {
        fileName: "notes.txt",
        mimeType: "text/plain",
        content: Buffer.from("lecture notes").toString("base64"),
      };
      const add = async () => {
        const res = await client.call("materials.import", file);
        return (res as { result: { id: string; sha256: string } }).result;
      };
      await client.call("demo.clear");
      const real = await add();
      await client.call("demo.load");
      const demo = await add();
      expect(demo.id).not.toBe(real.id);
      expect(await client.call("materials.delete", { id: demo.id })).toMatchObject({
        result: { deleted: true },
      });
      await client.call("demo.clear");
      expect(resolveBlobPath(server.dir, real.sha256)).not.toBeNull();
      await client.call("materials.delete", { id: real.id });
      expect(resolveBlobPath(server.dir, real.sha256)).toBeNull();
    } finally {
      client.close();
      await server.close();
    }
  });

  it("handles listAnnotationOps rejection in annotations.subscribe without crashing the server", async () => {
    const server = await startTestServer();
    (
      server.store as { listAnnotationOps: typeof server.store.listAnnotationOps }
    ).listAnnotationOps = async () => {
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

  it("restarts prefetch on a second sync for newly discovered PDFs and cancels prefetch + clears all university sessions on wipeAll", async () => {
    const dir = makeTempDir("hayzen-prefetch-rpc-");
    const store = createSqliteSemesterStore({ dataDir: dir });
    const makePdfMat = (id: string, topic: string): CourseMaterial => ({
      id: id as MaterialId,
      courseId: "crs_comp" as CourseId,
      sourceKind: "brightspace_content",
      modulePath: "Week 1",
      title: id,
      fileName: `${id}.pdf`,
      mimeType: "application/pdf",
      byteSize: 0,
      pageCount: 0,
      downloadState: "metadata",
      remoteOrgUnitId: "123",
      remoteTopicId: topic,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });

    let firstStarted!: () => void;
    const firstStartedP = new Promise<void>((r) => {
      firstStarted = r;
    });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const fetchedTopics: string[] = [];
    const clearedUniversities: string[] = [];
    const pdfBytes = pageTreeFixture();

    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => undefined,
      checkSession: async () => true,
      fetchJson: async () => ({ status: 200, data: {}, isJson: true, redirectedToSso: false }),
      fetchBinary: vi.fn(async (_uni, apiPath, signal) => {
        const topic = /topics\/(\d+)\//.exec(apiPath)?.[1] ?? "";
        fetchedTopics.push(topic);
        if (topic === "1" && fetchedTopics.filter((t) => t === "1").length === 1) {
          firstStarted();
          await Promise.race([
            firstGate,
            new Promise<void>((resolve) =>
              signal?.addEventListener("abort", () => resolve(), { once: true }),
            ),
          ]);
          if (signal?.aborted) {
            return {
              status: 0,
              bytes: Buffer.alloc(0),
              contentType: "application/octet-stream",
              redirectedToSso: false,
            };
          }
        }
        return {
          status: 200,
          bytes: pdfBytes,
          contentType: "application/pdf",
          redirectedToSso: false,
        };
      }),
      clearSession: vi.fn(async (uni) => {
        clearedUniversities.push(uni);
      }),
    };

    let syncCount = 0;
    const brightspace: BrightspaceService = {
      status: async () => store.getConnection(),
      reconcileSessionState: async () => undefined,
      connect: async () => store.getConnection(),
      disconnect: async () => store.getConnection(),
      subscribeProgress: () => () => undefined,
      emitProgress: () => undefined,
      syncNow: async () => {
        syncCount += 1;
        await store.applyBrightspaceSync({
          universityId: "carleton",
          courses: [],
          assessments: [],
          sources: [],
          materials:
            syncCount === 1
              ? [makePdfMat("mat_1", "1")]
              : [makePdfMat("mat_1", "1"), makePdfMat("mat_2", "2")],
          proposedChanges: [],
          syncedAt: new Date().toISOString(),
        });
        return { connection: await store.getConnection(), coursesSynced: 0, changesProposed: 0 };
      },
    };

    const rpc = await startRpcServer({
      version: "2.0.0-test",
      dataDir: dir,
      store,
      secrets: createDevFileSecretStore(dir),
      brightspace,
      bridge,
      ai: stubAi,
    });
    const client = await connectRpc(rpc.wsUrl, rpc.token);
    try {
      // Sync #1 lists mat_1 and begins prefetching it.
      const s1 = await client.call("brightspace.syncNow", {});
      expect(s1.ok).toBe(true);
      await firstStartedP;

      // Sync #2 runs while sync #1's prefetch is still in flight and discovers mat_2.
      const s2 = await client.call("brightspace.syncNow", {});
      expect(s2.ok).toBe(true);
      releaseFirst();

      await vi.waitFor(
        async () => {
          const list = await store.listMaterials();
          const m2 = list.find((m) => m.id === "mat_2");
          expect(m2?.downloadState).toBe("indexed");
        },
        { timeout: 10_000 },
      );

      // Switch settings.universityId away from carleton while carleton connection exists, then wipeAll.
      await store.updateSettings({ universityId: "uottawa" as never });
      const wipe = await client.call("data.wipeAll", { confirm: "DELETE_MY_DATA" });
      expect(wipe.ok).toBe(true);
      expect(clearedUniversities).toContain("uottawa");
      expect(clearedUniversities).toContain("carleton");
    } finally {
      client.close();
      await rpc.close();
      await store.close();
    }
  });
});

it("wipes saved host identity, outstanding grants, install tickets and devices", async () => {
  const dir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir: dir });
  const secrets = createDevFileSecretStore(dir);
  const pairing = createPairingService({ dataDir: dir });
  const rpc = await startRpcServer({
    version: "test",
    dataDir: dir,
    store,
    secrets,
    pairing,
    brightspace: createBrightspaceService({ store, bridge: null }),
    bridge: null,
    ai: stubAi,
  });
  const client = await connectRpc(rpc.wsUrl, rpc.token);
  try {
    await secrets.set("ai:chatgpt_host_id", "test-id");
    const grant = pairing.createPairingGrant();
    const device = pairing.redeemPairingGrant(pairing.createPairingGrant().code, "test", "ipados");
    const ticket = pairing.createInstallTicket(device.deviceId);
    const wipe = await client.call("data.wipeAll", { confirm: "DELETE_MY_DATA" });
    expect(wipe.ok).toBe(true);
    expect(await secrets.get("ai:chatgpt_host_id")).toBeNull();
    expect(() => pairing.redeemPairingGrant(grant.code, "test", "ipados")).toThrow();
    expect(() => pairing.redeemInstallTicket(ticket.code)).toThrow();

    expect(pairing.listDevices()).toEqual([]);
    expect(createPairingService({ dataDir: dir }).listDevices()).toEqual([]);
  } finally {
    client.close();
    await rpc.close();
    await store.close();
  }
});

it.each(["brightspace.syncNow", "university.syncAll"])(
  "invalidates an in-flight %s across wipe",
  async (method) => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const bridge: BrightspaceBridge = {
      openSignInWindow: async () => {},
      checkSession: async () => true,
      clearSession: async () => {},
      fetchJson: async (_uni, path) => {
        if (path.includes("versions"))
          return {
            status: 200,
            isJson: true,
            redirectedToSso: false,
            data: ["lp", "le"].map((ProductCode) => ({ ProductCode, LatestVersion: "1.0" })),
          };
        entered();
        await gate;
        return {
          status: 200,
          isJson: true,
          redirectedToSso: false,
          data: { Items: [], PagingInfo: { HasMoreItems: false } },
        };
      },
    };
    const rpc = await startRpcServer({
      version: "test",
      dataDir: dir,
      store,
      secrets: createDevFileSecretStore(dir),
      brightspace: createBrightspaceService({ store, bridge }),
      bridge,
      ai: stubAi,
    });
    const client = await connectRpc(rpc.wsUrl, rpc.token);
    try {
      const syncing = client.call(method, { universityId: "carleton" });
      await started;
      expect((await client.call("data.wipeAll", { confirm: "DELETE_MY_DATA" })).ok).toBe(true);
      const list = vi.spyOn(store, "listMaterials");
      release();
      expect(await syncing).toMatchObject({ ok: false, error: { code: "Unavailable" } });
      expect((await store.getSemester()).courses).toEqual([]);
      const db = new DatabaseSync(join(dir, "hayzen.db"), { readOnly: true });
      try {
        expect(db.prepare("SELECT provider FROM connections").all()).toEqual([]);
      } finally {
        db.close();
      }
      expect(list).not.toHaveBeenCalled();
    } finally {
      release();
      client.close();
      await rpc.close();
      await store.close();
    }
  },
);
