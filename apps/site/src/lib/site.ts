export const REPO = "omaribrahim6/hayzen";
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases`;
export const ISSUES_URL = `${REPO_URL}/issues`;
export const CONTRIBUTING_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md`;
export const UNIVERSITIES_GUIDE_URL = `${REPO_URL}/blob/main/CONTRIBUTING-UNIVERSITIES.md`;
export const SECURITY_URL = `${REPO_URL}/blob/main/SECURITY.md`;
export const USER_GUIDE_URL = `${REPO_URL}/blob/main/docs/user/README.md`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;

/** Universities with a built-in manifest in packages/core/src/universities.ts. */
export const UNIVERSITIES = [
  {
    id: "carleton",
    name: "Carleton University",
    systems: ["Brightspace", "Carleton Central", "myAudit"],
    note: "One MyCarletonOne sign-in covers all three.",
  },
  {
    id: "uottawa",
    name: "University of Ottawa",
    systems: ["Brightspace"],
    note: "uOttawa grade scale built in. uoZone is next.",
  },
] as const;

/** Providers from apps/server/src/ai/providers.ts, grouped the way a student thinks about them. */
export const AI_PROVIDERS = [
  { name: "Claude", how: "Claude Code subscription or API key", glyph: "C", hue: 22 },
  { name: "ChatGPT", how: "Sign in with ChatGPT or Codex CLI", glyph: "G", hue: 160 },
  { name: "Gemini", how: "Antigravity subscription or API key", glyph: "✦", hue: 220 },
  { name: "Ollama", how: "Runs fully offline, free", glyph: "O", hue: 0 },
  { name: "OpenRouter", how: "Any OpenAI-compatible key", glyph: "R", hue: 265 },
  { name: "Groq", how: "OpenAI-compatible key", glyph: "Q", hue: 12 },
] as const;
