import type { QuoteAnchor, SourceId } from "@hayzen/contracts";

const CONTEXT_LENGTH = 32;

/**
 * Create a resilient quote anchor with UTF-16 offsets and surrounding prefix/suffix context
 * (adapted from t3code's AssistantCitation anchoring design).
 */
export function createQuoteAnchor(fullText: string, quote: string): QuoteAnchor | undefined {
  const trimmed = quote.trim();
  if (!trimmed) return undefined;
  const text = trimmed.slice(0, 4000);
  const start = fullText.indexOf(text);
  if (start === -1) return undefined;
  const end = start + text.length;
  return {
    text,
    start,
    end,
    prefix: fullText.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    suffix: fullText.slice(end, Math.min(fullText.length, end + CONTEXT_LENGTH)),
  };
}

/**
 * Resolve a stored QuoteAnchor back into a (possibly re-extracted) source body.
 * Checks exact offsets first, then falls back to prefix+quote+suffix context search.
 */
export function resolveQuoteAnchor(
  fullText: string,
  anchor: QuoteAnchor,
): { readonly start: number; readonly end: number } | null {
  if (!anchor.text) return null;
  if (fullText.slice(anchor.start, anchor.end) === anchor.text) {
    return { start: anchor.start, end: anchor.end };
  }
  const needle = `${anchor.prefix}${anchor.text}${anchor.suffix}`;
  const contextualIdx = fullText.indexOf(needle);
  if (contextualIdx !== -1) {
    const start = contextualIdx + anchor.prefix.length;
    return { start, end: start + anchor.text.length };
  }
  const plainIdx = fullText.indexOf(anchor.text);
  if (plainIdx !== -1) {
    return { start: plainIdx, end: plainIdx + anchor.text.length };
  }
  return null;
}

const CITATION_REGEX = /\[S:([A-Za-z0-9_.:-]+)\]/g;

/** Extract all `[S:<sourceId>]` markers from an assistant reply in order of appearance. */
export function extractCitedSourceIds(text: string): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(CITATION_REGEX)) {
    const id = match[1];
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Verify assistant citations strictly against the set of source IDs actually returned by tool calls
 * during the same turn (PRODUCT.md evidence rule).
 */
export function verifyCitations(
  text: string,
  allowedSourceIds: ReadonlySet<string>,
): {
  readonly verifiedSourceIds: ReadonlyArray<SourceId>;
  readonly invalidSourceIds: ReadonlyArray<string>;
} {
  const cited = extractCitedSourceIds(text);
  const verifiedSourceIds: SourceId[] = [];
  const invalidSourceIds: string[] = [];
  for (const id of cited) {
    if (allowedSourceIds.has(id)) {
      verifiedSourceIds.push(id as SourceId);
    } else {
      invalidSourceIds.push(id);
    }
  }
  return { verifiedSourceIds, invalidSourceIds };
}
