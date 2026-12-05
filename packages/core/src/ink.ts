import type { InkStroke, NormalizedRect } from "@hayzen/contracts";

export type InkPoint = readonly [number, number];

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function perpendicularDistance(pt: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(pt[0] - a[0], pt[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / lenSq));
  return Math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy));
}

/**
 * Ramer-Douglas-Peucker polyline simplification in normalized [0..1] page coordinates.
 * Cuts 120Hz Apple Pencil point counts by ~60-80% with zero visible loss so live WS sync
 * and SQLite annotation_ops stay tiny and fast.
 */
export function simplifyInkPoints(
  points: ReadonlyArray<InkPoint>,
  epsilon = 0.0012,
): Array<[number, number]> {
  if (points.length <= 2) {
    return points.map(([x, y]) => [round4(clamp01(x)), round4(clamp01(y))]);
  }

  const rdp = (start: number, end: number, out: number[]): void => {
    let maxDist = -1;
    let index = -1;
    const a = points[start]!;
    const b = points[end]!;
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistance(points[i]!, a, b);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > epsilon && index !== -1) {
      rdp(start, index, out);
      out.push(index);
      rdp(index, end, out);
    }
  };

  const keep = [0];
  rdp(0, points.length - 1, keep);
  keep.push(points.length - 1);
  return keep.map((idx) => {
    const [x, y] = points[idx]!;
    return [round4(clamp01(x)), round4(clamp01(y))];
  });
}

/** Converts normalized [0..1] stroke points into a smooth quadratic-midpoint SVG path in viewBox (0..1000). */
export function inkStrokeToSvgPath(stroke: Pick<InkStroke, "points">, scale = 1000): string {
  const pts = stroke.points;
  if (pts.length === 0) return "";
  const sx = (x: number) => Math.round(x * scale * 10) / 10;
  const sy = (y: number) => Math.round(y * scale * 10) / 10;
  if (pts.length === 1) {
    const [x, y] = pts[0]!;
    return `M ${sx(x)} ${sy(y)} L ${sx(x)} ${sy(y)}`;
  }
  if (pts.length === 2) {
    const [x0, y0] = pts[0]!;
    const [x1, y1] = pts[1]!;
    return `M ${sx(x0)} ${sy(y0)} L ${sx(x1)} ${sy(y1)}`;
  }

  const parts: string[] = [`M ${sx(pts[0]![0])} ${sy(pts[0]![1])}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[i + 1]!;
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    parts.push(`Q ${sx(x1)} ${sy(y1)} ${sx(midX)} ${sy(midY)}`);
  }
  const last = pts[pts.length - 1]!;
  parts.push(`L ${sx(last[0])} ${sy(last[1])}`);
  return parts.join(" ");
}

/** Computes the normalized [0..1] bounding rectangle of one or more strokes (with optional padding). */
export function inkStrokesBounds(
  strokes: ReadonlyArray<Pick<InkStroke, "points">>,
  padding = 0.008,
): NormalizedRect | null {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  let count = 0;
  for (const s of strokes) {
    for (const [x, y] of s.points) {
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (count === 0) return null;
  const x = clamp01(minX - padding);
  const y = clamp01(minY - padding);
  const right = clamp01(maxX + padding);
  const bottom = clamp01(maxY + padding);
  return {
    x: round4(x),
    y: round4(y),
    w: round4(Math.max(0.005, right - x)),
    h: round4(Math.max(0.005, bottom - y)),
  };
}

/** Returns true if two normalized rectangles overlap (used for Apple Pencil lasso selection & eraser hit-testing). */
export function rectsOverlap(a: NormalizedRect, b: NormalizedRect): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}
