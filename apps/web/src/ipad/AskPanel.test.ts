import type { ChatEvent, ChatMessage, ThreadId } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { expect, it } from "vitest";
import { nextThread, turnsOf, withFailures } from "./AskPanel";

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
      ["assistant", "Cut sh", true],
      ["user", "Asked on the other screen meanwhile"],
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
  expect(turns.map((t) => t.about)).toEqual(["L04.pdf · p.2, Lab 4", "", "", ""]);
  expect(turns.every((t) => t.done)).toBe(true);
});

it("keeps why a question of this phone failed, until the computer has an answer", () => {
  type Turn = Parameters<typeof withFailures>[0][number];
  const turn = (question: string, rest: object = {}) => ({ question, ...rest }) as Turn;
  const first = turn("What is due?", { message: {} });
  const failed = turn("And then?", { error: "Too many requests" });
  const saved = turn("And then?");
  const answered = turn("And then?", { message: {} });
  const later = turn("Later", { message: {} });
  expect(withFailures([first, saved], [first, failed])).toEqual([first, failed]);
  expect(withFailures([first, saved, later], [first, failed])).toEqual([first, failed, later]);
  // Tried again on the computer.
  expect(withFailures([first, saved], [first, failed], true)).toEqual([first, saved]);
  expect(withFailures([first, answered], [first, failed])).toEqual([first, answered]);
  // It never reached the computer, and then a later one did.
  expect(withFailures([first], [first, failed])).toEqual([first, failed]);
  expect(withFailures([first, later], [first, failed, later])).toEqual([first, later]);
  const alsoFailed = turn("Later", { error: "Too many requests" });
  const both = [first, failed, alsoFailed];
  expect(withFailures([first, turn("Later")], both)).toEqual([first, alsoFailed]);
  // Another screen asked something, after it or before it.
  expect(withFailures([first, later], [first, failed])).toEqual([first, later]);
  expect(withFailures([later, first], [first, failed])).toEqual([later, first, failed]);
});
