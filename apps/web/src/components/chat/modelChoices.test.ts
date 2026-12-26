import { describe, expect, it } from "vitest";
import { modelChoices, modelCostNote } from "./providers";

describe("modelCostNote", () => {
  it("warns that Fable in Claude Code can use paid credits, by alias or exact ID", () => {
    expect(modelCostNote("claude_cli", "fable")).toMatch(/paid usage credits/);
    expect(modelCostNote("claude_cli", "claude-fable-5-2")).toMatch(/paid usage credits/);
  });
  it("says nothing for other models or for a student's own API key", () => {
    expect(modelCostNote("claude_cli", "opus")).toBeNull();
    expect(modelCostNote("claude_cli", "default")).toBeNull();
    expect(modelCostNote("anthropic", "claude-fable-5-2")).toBeNull();
  });
});

describe("model picker catalog", () => {
  it("uses the IDs returned by an available provider, not stale saved choices", () => {
    expect(
      modelChoices(
        { models: ["gpt-6.3-astra", "gpt-6.3-astra", "org/custom:free"], names: {}, error: null },
        "old",
        "not-returned",
      ),
    ).toEqual(["gpt-6.3-astra", "org/custom:free"]);
  });
  it("does not treat a verified empty list as a successful fallback", () => {
    expect(modelChoices({ models: [], names: {}, error: null }, "saved", "saved")).toEqual([]);
  });
  it("can display saved choices when discovery is unavailable", () => {
    expect(modelChoices({ models: [], names: {}, error: "Offline" }, "saved", "saved")).toEqual([
      "saved",
    ]);
  });
});
