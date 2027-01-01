import type { ChatEvent, ChatMessage, ThreadId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { expect, it } from "vitest";
import { nextThread, turnsOf } from "./AskPanel";

const old = "thr_old" as ThreadId;
const error = (code: string, threadId = old): ChatEvent => ({
  type: "error",
  threadId,
  code,
  message: "",
});

it("starts a new chat after the desktop deleted or forgot this one, and only then", () => {
  expect(nextThread(old, new HayzenRpcError("Unauthorized", "restarted"))).toBeNull();
  expect(nextThread(old, error("NotFound"))).toBeNull();
  expect(nextThread(old, error("Unauthorized"))).toBe(old);
  expect(nextThread(old, new HayzenRpcError("Unavailable", "offline"))).toBe(old);
  expect(nextThread(old, error("ProviderError"))).toBe(old);
  expect(nextThread(null, error("ProviderError"))).toBe(old);
  expect(nextThread(old, error("NoProvider", "thr_unsaved_1" as ThreadId))).toBe(old);
});

it("pairs each saved question with its answer, and keeps one that never got an answer", () => {
  const messages = (
    [
      ["user", "What is due?"],
      ["assistant", "Lab 4."],
      ["user", "And after that?"],
      ["user", "Asked on the other screen meanwhile"],
      ["assistant", "Cut sh", true],
      ["assistant", "Lab 5."],
      ["user", "Hello?"],
    ] as const
  ).map(([role, content, stopped], i) => {
    const contextItems = i ? [] : [{ label: "L04.pdf", pageNumber: 2 }, { label: "Lab 4" }];
    return { role, content, stopped, contextItems } as unknown as ChatMessage;
  });
  const turns = turnsOf(messages);
  const answers = [
    ["What is due?", "Lab 4."],
    ["And after that?", "Cut sh"],
    ["Asked on the other screen meanwhile", "Lab 5."],
    ["Hello?", ""],
  ];
  expect(turns.map((t) => [t.question, t.answer])).toEqual(answers);
  const meanwhile = turnsOf(messages.slice(0, 5), true);
  expect(meanwhile.map((t) => t.answer)).toEqual(["Lab 4.", "Cut sh", ""]);
  expect(turns.map((t) => t.about)).toEqual(["L04.pdf · p.2, Lab 4", "", "", ""]);
  expect(turns.every((t) => t.done)).toBe(true);
});
