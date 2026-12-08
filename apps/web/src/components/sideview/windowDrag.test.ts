import { describe, expect, it } from "vitest";
import { clampRect, dragRect, MIN_WINDOW_H, MIN_WINDOW_W, snapRect, snapTargetAt } from "./windowDrag";

// The work area right of a 240px sidebar and under a 48px top bar, on a 1440 x 900 window.
const desk = { x: 240, y: 48, w: 1200, h: 852 };
const side = { x: 980, y: 48, w: 460, h: 852 };

describe("snapping", () => {
  it("puts a window back when dropped over the Side View or against the right edge", () => {
    expect(snapTargetAt({ x: 1100, y: 400 }, desk, side)).toBe("dock");
    expect(snapTargetAt({ x: 1439, y: 400 }, desk, null)).toBe("dock");
    expect(snapRect("dock", desk, side, 460)).toEqual(side);
    // A closed Side View is outlined where it will open.
    expect(snapRect("dock", desk, null, 460)).toEqual({ x: 980, y: 48, w: 460, h: 852 });
  });

  it("fills the left half at the left edge and everything at the top edge, including over the sidebar and top bar", () => {
    expect(snapTargetAt({ x: 250, y: 400 }, desk, side)).toBe("left");
    expect(snapTargetAt({ x: 100, y: 400 }, desk, side)).toBe("left");
    expect(snapRect("left", desk, side, 460)).toEqual({ x: 240, y: 48, w: 600, h: 852 });
    expect(snapTargetAt({ x: 600, y: 20 }, desk, side)).toBe("fill");
    expect(snapRect("fill", desk, side, 460)).toEqual(desk);
  });

  it("leaves a window where it is anywhere else", () => {
    expect(snapTargetAt({ x: 600, y: 400 }, desk, side)).toBeNull();
    expect(snapTargetAt({ x: 600, y: 400 }, desk, null)).toBeNull();
  });
});

describe("window geometry", () => {
  it("moves by the pointer's travel and resizes from the side or corner grabbed, never below the minimum", () => {
    const start = { x: 400, y: 100, w: 600, h: 700 };
    expect(dragRect("move", start, 30, -20)).toEqual({ x: 430, y: 80, w: 600, h: 700 });
    expect(dragRect("e", start, 50, 99)).toEqual({ x: 400, y: 100, w: 650, h: 700 });
    expect(dragRect("w", start, 50, 0)).toEqual({ x: 450, y: 100, w: 550, h: 700 });
    expect(dragRect("se", start, -1000, -1000)).toEqual({ x: 400, y: 100, w: MIN_WINDOW_W, h: MIN_WINDOW_H });
    // Shrinking from the left stops at the minimum without the right edge drifting.
    const sw = dragRect("sw", start, 1000, 0);
    expect(sw.w).toBe(MIN_WINDOW_W);
    expect(sw.x + sw.w).toBe(start.x + start.w);
  });

  it("keeps a window's title bar on screen after the window or the screen changes size", () => {
    expect(clampRect({ x: 2000, y: -50, w: 600, h: 500 }, 1440, 900)).toEqual({ x: 1344, y: 0, w: 600, h: 500 });
    expect(clampRect({ x: -900, y: 2000, w: 600, h: 500 }, 1440, 900)).toEqual({ x: -504, y: 860, w: 600, h: 500 });
    expect(clampRect({ x: 0, y: 0, w: 3000, h: 3000 }, 1440, 900)).toEqual({ x: 0, y: 0, w: 1440, h: 900 });
  });
});
