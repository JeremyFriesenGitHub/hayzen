import { describe, expect, it } from "vitest";
import { canRecall, PROMPT_HISTORY_IDLE, promptHistory, stepPromptHistory } from "./promptHistory";

describe("prompt history", () => {
  const entries = promptHistory(["What's due?", "What's due?", "  ", "Plan my week"]);

  it("collapses repeats and blanks", () => {
    expect(entries).toEqual(["What's due?", "Plan my week"]);
  });

  it("walks back from the newest and returns to the stashed draft", () => {
    const a = stepPromptHistory(entries, PROMPT_HISTORY_IDLE, "", "older")!;
    expect(a.draft).toBe("Plan my week");
    const b = stepPromptHistory(entries, a.state, a.draft, "older")!;
    expect(b.draft).toBe("What's due?");
    expect(stepPromptHistory(entries, b.state, b.draft, "older")).toBeNull();
    const c = stepPromptHistory(entries, b.state, b.draft, "newer")!;
    expect(c.draft).toBe("Plan my week");
    const d = stepPromptHistory(entries, c.state, c.draft, "newer")!;
    expect(d).toEqual({ state: PROMPT_HISTORY_IDLE, draft: "" });
  });

  it("only starts from an empty composer and stops once the recalled text is edited", () => {
    expect(canRecall(entries, PROMPT_HISTORY_IDLE, "half-typed")).toBe(false);
    expect(canRecall(entries, PROMPT_HISTORY_IDLE, "")).toBe(true);
    expect(canRecall(entries, { index: 1, stash: "" }, "Plan my week")).toBe(true);
    expect(canRecall(entries, { index: 1, stash: "" }, "Plan my week!")).toBe(false);
  });
});
