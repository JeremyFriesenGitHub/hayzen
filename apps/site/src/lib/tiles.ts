import claudeSvg from "@lobehub/icons-static-svg/icons/claude-color.svg?raw";
import geminiSvg from "@lobehub/icons-static-svg/icons/gemini-color.svg?raw";
import groqSvg from "@lobehub/icons-static-svg/icons/groq.svg?raw";
import ollamaSvg from "@lobehub/icons-static-svg/icons/ollama.svg?raw";
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import openrouterSvg from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";
import type { BadgeImage } from "@/components/ui/images-badge";

/**
 * Provider tiles for the hero ImagesBadge: each provider's real logo (from LobeHub's MIT-licensed
 * icon set) centred on a tile in that brand's own colours. Logos are trademarks of their owners
 * and are used only to say which services Hayzen connects to (see THIRD-PARTY-NOTICES.md).
 */
function tile(svg: string, bg: string, fg: string, scale = 0.6): string {
  const size = 96 * scale;
  const offset = (96 - size) / 2;
  const logo = svg
    .replace(/<title>.*?<\/title>/, "")
    .replace(/\s(height|width)="1em"/g, "")
    .replace(/\sstyle="[^"]*"/, "")
    .replace("<svg ", `<svg x="${offset}" y="${offset}" width="${size}" height="${size}" `)
    .replaceAll("currentColor", fg);
  const out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${bg}"/>${logo}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(out)}`;
}

export const PROVIDER_TILES: BadgeImage[] = [
  { src: tile(claudeSvg, "#F4EFE6", "#D97757"), alt: "Claude" },
  { src: tile(openaiSvg, "#FFFFFF", "#0D0D0D"), alt: "ChatGPT" },
  { src: tile(geminiSvg, "#FFFFFF", "#1F1F1F"), alt: "Gemini" },
  { src: tile(ollamaSvg, "#FFFFFF", "#000000"), alt: "Ollama" },
  { src: tile(openrouterSvg, "#6566F1", "#FFFFFF", 0.56), alt: "OpenRouter" },
  { src: tile(groqSvg, "#F55036", "#FFFFFF", 0.56), alt: "Groq" },
];
