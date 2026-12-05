import type { BadgeImage } from "@/components/ui/images-badge";
import { AI_PROVIDERS } from "./site";

/**
 * Generated provider tiles for the ImagesBadge: a dithered dot field in each provider's hue
 * with a single glyph. No third-party logos are shipped; the provider name lives in `alt`.
 */
function tile(glyph: string, hue: number, seed: number): string {
  const dots: string[] = [];
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      // Brighter toward the top-left, ordered-dither style.
      const v = 1 - (x + y) / 24 + (((x * 7 + y * 13 + seed) % 5) - 2) * 0.06;
      if (v > 0.35) {
        const r = (0.35 + v * 0.55).toFixed(2);
        dots.push(`<circle cx="${x * 8 + 4}" cy="${y * 8 + 4}" r="${r}" />`);
      }
    }
  }
  const bg = hue === 0 ? "hsl(0 0% 86%)" : `hsl(${hue} 70% 72%)`;
  const ink = hue === 0 ? "hsl(0 0% 10%)" : `hsl(${hue} 60% 14%)`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${bg}"/><g fill="${ink}" opacity=".28">${dots.join("")}</g><text x="48" y="50" text-anchor="middle" dominant-baseline="central" font-family="Bricolage Grotesque Variable, Geist, system-ui, sans-serif" font-weight="800" font-size="46" fill="${ink}">${glyph}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const PROVIDER_TILES: BadgeImage[] = AI_PROVIDERS.map((p, i) => ({
  src: tile(p.glyph, p.hue, i * 3),
  alt: p.name,
}));
