import type { ChatMessage } from "@hayzen/contracts";
import { expect, it } from "vitest";
import { withoutExchange } from "./chat.js";

it("takes out one question with its answer and keeps what was asked after it", () => {
  const chat = ["q1", "a1", "q2", "q3", "a3"].map(
    (id) => ({ id, role: id.startsWith("q") ? "user" : "assistant" }) as ChatMessage,
  );
  const without = (id?: string) => withoutExchange(chat, id)?.map((m) => m.id);
  expect(without("q1")).toEqual(["q2", "q3", "a3"]);
  expect(without("q2")).toEqual(["q1", "a1", "q3", "a3"]);
  expect(without("q3")).toEqual(["q1", "a1", "q2"]);
  for (const id of ["a1", "gone", undefined]) expect(without(id)).toBeUndefined();
});
