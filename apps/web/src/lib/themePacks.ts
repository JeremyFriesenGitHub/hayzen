import type { AppSettings, AppSettingsPatch, ThemeId, ThemePack, ThemePackTokens } from "@hayzen/contracts";
import { THEME_PACK_FILE_SUFFIX, THEME_PACK_MAX_FILE_CHARS, THEME_PACK_MAX_INSTALLED, THEME_TOKEN_KEYS, type ThemeTokenKey } from "@hayzen/contracts/protocol";
import { parseThemePackJson, serializeThemePack, THEME_TEXTURE_ALPHA, THEME_TEXTURE_EFFECTS, themePackMode, validateThemePack, type ThemeMode, type ThemePackResult } from "@hayzen/core";

/**
 * Theme packs in the renderer: the bundled gallery, install/remove/use as settings patches, and
 * painting a validated pack onto <html> (styles/theme-packs.css reads what this writes).
 *
 * Every pack is run through @hayzen/core validateThemePack() right before it is painted, whether
 * it came from the gallery, a file, settings or the boot cache, so nothing unchecked reaches CSS.
 */

// ── Gallery (bundled, read offline) ─────────────────────────────────────────

/**
 * The gallery ships inside the app: the same files hayzen.ca/themes offers for download
 * (apps/site/public/themes). Nothing is fetched at runtime.
 */
const BUNDLED = import.meta.glob<unknown>("../../../site/public/themes/*.hayzen-theme.json", { eager: true, import: "default" });

let galleryCache: ReadonlyArray<ThemePack> | null = null;

/** The bundled themes that pass validation, in catalog-file order (alphabetical by file). */
export function galleryThemes(): ReadonlyArray<ThemePack> {
  if (galleryCache) return galleryCache;
  const out: ThemePack[] = [];
  for (const key of Object.keys(BUNDLED).sort()) {
    const res = validateThemePack(BUNDLED[key]);
    if (res.ok) out.push(res.pack);
  }
  galleryCache = out;
  return out;
}

// ── Gallery state as settings patches ───────────────────────────────────────

export interface GalleryEntry {
  readonly pack: ThemePack;
  readonly installed: boolean;
  readonly active: boolean;
  /** Imported from a file rather than shipped with Hayzen. */
  readonly imported: boolean;
}

type ThemeSettings = Pick<AppSettings, "installedThemes" | "themePackId">;

/** Gallery themes first, then imported ones, each marked installed / active. */
export function galleryEntries(settings: ThemeSettings | null | undefined, gallery: ReadonlyArray<ThemePack> = galleryThemes()): ReadonlyArray<GalleryEntry> {
  const installed = settings?.installedThemes ?? [];
  const activeId = settings?.themePackId ?? null;
  const galleryIds = new Set(gallery.map((p) => p.id));
  const byId = new Map(installed.map((p) => [p.id, p]));
  return [
    ...gallery.map((p) => ({ pack: byId.get(p.id) ?? p, installed: byId.has(p.id), active: activeId === p.id && byId.has(p.id), imported: false })),
    ...installed.filter((p) => !galleryIds.has(p.id)).map((p) => ({ pack: p, installed: true, active: activeId === p.id, imported: true })),
  ];
}

/** The installed pack in use, validated, or null for a stock palette. */
export function activeThemePack(settings: ThemeSettings | null | undefined): ThemePack | null {
  const id = settings?.themePackId;
  if (!id) return null;
  const found = settings?.installedThemes.find((p) => p.id === id);
  if (!found) return null;
  const res = validateThemePack(found);
  return res.ok ? res.pack : null;
}

export class ThemeLimitError extends Error {
  constructor() {
    super(`You can keep up to ${THEME_PACK_MAX_INSTALLED} themes. Remove one first.`);
  }
}

/** Installs (or updates, by id) a pack and switches to it. Throws when the pack is invalid or the list is full. */
export function installThemePatch(settings: ThemeSettings, pack: ThemePack): AppSettingsPatch {
  const res = validateThemePack(pack);
  if (!res.ok) throw new Error(res.errors[0] ?? "This theme can't be used");
  const exists = settings.installedThemes.some((p) => p.id === res.pack.id);
  if (!exists && settings.installedThemes.length >= THEME_PACK_MAX_INSTALLED) throw new ThemeLimitError();
  const installedThemes = exists ? settings.installedThemes.map((p) => (p.id === res.pack.id ? res.pack : p)) : [...settings.installedThemes, res.pack];
  return { installedThemes, themePackId: res.pack.id };
}

/** Uninstalls a pack; removing the one in use goes back to the stock palette. */
export function removeThemePatch(settings: ThemeSettings, id: string): AppSettingsPatch {
  return {
    installedThemes: settings.installedThemes.filter((p) => p.id !== id),
    ...(settings.themePackId === id ? { themePackId: null } : {}),
  };
}

/** Back to one of the seven stock palettes. Installed packs stay installed. */
export function stockPalettePatch(themeId: ThemeId): AppSettingsPatch {
  return { themeId, themePackId: null };
}

// ── Files ───────────────────────────────────────────────────────────────────

export function isThemeFileName(name: string): boolean {
  return name.toLowerCase().endsWith(THEME_PACK_FILE_SUFFIX);
}

export function themeFileName(pack: Pick<ThemePack, "id">): string {
  return `${pack.id}${THEME_PACK_FILE_SUFFIX}`;
}

/** Reads a dropped or picked file. The size cap is checked before the text is read. */
export async function readThemeFile(file: Blob & { readonly name?: string }): Promise<ThemePackResult> {
  // Bytes, not characters: allow for multi-byte UTF-8; parseThemePackJson checks the exact length.
  if (file.size > THEME_PACK_MAX_FILE_CHARS * 4) {
    return { ok: false, errors: [`Theme files are at most ${Math.round(THEME_PACK_MAX_FILE_CHARS / 1024)} KB`] };
  }
  return parseThemePackJson(await file.text());
}

export { serializeThemePack };

// ── Painting ────────────────────────────────────────────────────────────────

/** The parts of <html> this module touches; a plain object stands in for it in tests. */
export interface ThemeRoot {
  readonly dataset: Record<string, string | undefined>;
  readonly style: { setProperty(name: string, value: string): void; removeProperty(name: string): string };
}

const TOKEN_VARS: Readonly<Record<ThemeTokenKey, string>> = {
  canvas: "--t-canvas",
  card: "--t-card",
  ink: "--t-ink",
  accent: "--t-accent",
  accentInk: "--t-accent-ink",
  onAccent: "--t-on-accent",
  muted: "--t-muted",
  line: "--t-line",
  glow: "--hz-glow",
};
const PACK_VARS = [...Object.values(TOKEN_VARS), "--hz-tex-alpha"];
const PACK_DATA = ["themePack", "fx", "packBody", "packDisplay", "packRadius", "packBorder", "packShadow", "backdrop"] as const;

/** The custom properties a pack sets for one appearance. accentInk and glow fall back to the accent. */
export function themePackVars(pack: ThemePack, mode: ThemeMode): Record<string, string> {
  const tokens = pack[themePackMode(pack, mode)] as ThemePackTokens;
  const out: Record<string, string> = {};
  for (const key of THEME_TOKEN_KEYS) {
    const v = tokens[key];
    if (v) out[TOKEN_VARS[key]] = v;
  }
  out["--t-accent-ink"] ??= tokens.accent;
  out["--hz-glow"] ??= tokens.accent;
  const textures = (pack.effects ?? []).filter((e) => THEME_TEXTURE_EFFECTS.includes(e)).length;
  // Every texture together stays within the alpha the legibility gate measured.
  out["--hz-tex-alpha"] = `${((THEME_TEXTURE_ALPHA * 100) / Math.max(1, textures)).toFixed(2)}%`;
  return out;
}

/** The data attributes a pack sets (names as dataset keys). */
export function themePackData(pack: ThemePack): Record<(typeof PACK_DATA)[number], string | undefined> {
  return {
    themePack: pack.id,
    fx: pack.effects && pack.effects.length > 0 ? pack.effects.join(" ") : undefined,
    packBody: pack.font?.body,
    packDisplay: pack.font?.display,
    packRadius: pack.radius && pack.radius !== "default" ? pack.radius : undefined,
    packBorder: pack.border && pack.border !== "default" ? pack.border : undefined,
    packShadow: pack.shadow && pack.shadow !== "default" ? pack.shadow : undefined,
    backdrop: pack.backdrop,
  };
}

/**
 * Paints a pack (re-validated here) for one appearance, or clears every trace of one when `pack`
 * is null. Never touches data-theme-id (t3code.css owns that name); the palette attribute is set
 * by the caller.
 */
export function paintThemePack(root: ThemeRoot, pack: ThemePack | null, mode: ThemeMode): ThemePack | null {
  const checked = pack ? validateThemePack(pack) : null;
  for (const name of PACK_VARS) root.style.removeProperty(name);
  for (const key of PACK_DATA) delete root.dataset[key];
  if (!checked?.ok) return null;
  for (const [name, value] of Object.entries(themePackVars(checked.pack, mode))) root.style.setProperty(name, value);
  for (const [key, value] of Object.entries(themePackData(checked.pack))) if (value !== undefined) root.dataset[key] = value;
  return checked.pack;
}

// ── Boot cache: the active pack, so the next launch paints it before React mounts ──

const PACK_CACHE_KEY = "hayzen.themePack";

export function cacheThemePack(pack: ThemePack | null): void {
  try {
    if (pack) localStorage.setItem(PACK_CACHE_KEY, serializeThemePack(pack));
    else localStorage.removeItem(PACK_CACHE_KEY);
  } catch {
    // storage unavailable: the pack still applies once settings load
  }
}

export function readCachedThemePack(): ThemePack | null {
  try {
    const raw = localStorage.getItem(PACK_CACHE_KEY);
    if (!raw) return null;
    const res = parseThemePackJson(raw);
    return res.ok ? res.pack : null;
  } catch {
    return null;
  }
}
