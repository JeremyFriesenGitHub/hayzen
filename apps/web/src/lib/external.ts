/** Accept only http(s) links; anything else (javascript:, file:) is dropped. */
export function safeHttpUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Open a link in the student's browser (desktop) or a new tab (web preview). */
export function openExternal(raw: string | undefined | null): void {
  const url = safeHttpUrl(raw);
  if (!url) return;
  if (window.hayzen) void window.hayzen.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}
