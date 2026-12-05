import { describe, expect, it } from "vitest";
import { inkStrokesBounds, inkStrokeToSvgPath, rectsOverlap, simplifyInkPoints } from "./ink.js";

describe("Apple Pencil ink geometry helpers", () => {
  it("simplifies collinear 120Hz points drastically while preserving corners", () => {
    const denseLine: Array<[number, number]> = [];
    for (let i = 0; i <= 50; i++) denseLine.push([i / 100, 0.2]);
    for (let i = 1; i <= 50; i++) denseLine.push([0.5, 0.2 + i / 100]);

    const simplified = simplifyInkPoints(denseLine, 0.001);
    expect(simplified.length).toBeLessThan(8);
    expect(simplified[0]).toEqual([0, 0.2]);
    expect(simplified[simplified.length - 1]).toEqual([0.5, 0.7]);
  });

  it("produces smooth quadratic SVG path data and accurate normalized bounds", () => {
    const stroke = {
      points: [
        [0.1, 0.2] as [number, number],
        [0.2, 0.25] as [number, number],
        [0.3, 0.22] as [number, number],
      ],
    };
    const path = inkStrokeToSvgPath(stroke);
    expect(path).toContain("M 100 200");
    expect(path).toContain("Q 200 250");

    const bounds = inkStrokesBounds([stroke], 0);
    expect(bounds).toEqual({ x: 0.1, y: 0.2, w: 0.2, h: 0.05 });
    expect(rectsOverlap(bounds!, { x: 0.25, y: 0.21, w: 0.1, h: 0.1 })).toBe(true);
    expect(rectsOverlap(bounds!, { x: 0.6, y: 0.6, w: 0.1, h: 0.1 })).toBe(false);
  });
});
