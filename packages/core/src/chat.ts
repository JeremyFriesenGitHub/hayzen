import type { ChatMessage } from "@hayzen/contracts";

/**
 * A chat without one question and its answer, for editing that question or redoing the answer.
 * Later questions stay: another screen may have asked them meanwhile. Null if it isn't a question here.
 */
export function withoutExchange(
  messages: ReadonlyArray<ChatMessage>,
  questionId: string | undefined,
): ChatMessage[] | null {
  const at = messages.findIndex((m) => m.id === questionId && m.role === "user");
  if (at < 0) return null;
  const next = messages.findIndex((m, i) => i > at && m.role === "user");
  return [...messages.slice(0, at), ...(next < 0 ? [] : messages.slice(next))];
}
