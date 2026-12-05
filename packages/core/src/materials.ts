/**
 * Pure text/document chunking and page segmentation helpers (browser- and Node-safe).
 * Splits Markdown, plain text, or extracted PDF pages into clean searchable page entries.
 */

export interface ExtractedPageDraft {
  readonly pageNumber: number;
  readonly heading?: string | undefined;
  readonly textContent: string;
}

const MAX_TEXT_PAGE_CHARS = 3500;

function firstHeadingOf(text: string): string | undefined {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const md = /^#{1,4}\s+(.+)$/.exec(line);
    if (md?.[1]) return md[1].trim().slice(0, 120);
    if (line.length >= 3 && line.length <= 90) return line;
    break;
  }
  return undefined;
}

/** Splits Markdown or plain-text notes into stable logical pages by headings or form-feed/size boundaries. */
export function segmentTextDocument(rawText: string): ExtractedPageDraft[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [{ pageNumber: 1, textContent: "" }];
  }

  // Respect explicit form-feed page breaks if present
  if (normalized.includes("\f")) {
    const rawPages = normalized.split("\f").map((p) => p.trim()).filter(Boolean);
    return rawPages.map((textContent, i) => ({
      pageNumber: i + 1,
      heading: firstHeadingOf(textContent),
      textContent,
    }));
  }

  // Otherwise split cleanly on Markdown headings or size boundaries
  const lines = normalized.split("\n");
  const pages: ExtractedPageDraft[] = [];
  let buf: string[] = [];
  let bufLen = 0;

  const flush = () => {
    const textContent = buf.join("\n").trim();
    if (!textContent) return;
    pages.push({
      pageNumber: pages.length + 1,
      heading: firstHeadingOf(textContent),
      textContent,
    });
    buf = [];
    bufLen = 0;
  };

  for (const line of lines) {
    const isMajorHeading = /^#{1,2}\s+\S/.test(line);
    if (buf.length > 0 && ((isMajorHeading && bufLen > 600) || bufLen + line.length > MAX_TEXT_PAGE_CHARS)) {
      flush();
    }
    buf.push(line);
    bufLen += line.length + 1;
  }
  flush();

  return pages.length > 0 ? pages : [{ pageNumber: 1, textContent: normalized }];
}

/** Extracts text tokens from a decoded PDF content stream (`Tj`, `TJ`, `'`, `"`). */
export function extractTextFromPdfStream(streamText: string): string {
  const out: string[] = [];

  const unescapePdfString = (s: string): string =>
    s
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\")
      .replace(/\\([0-7]{1,3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));

  // Match TJ arrays [(hello) -20 (world)] TJ and Tj strings (hello) Tj
  const tokenRe = /\[((?:[^\[\]]|\([^)]*\))*)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(streamText)) !== null) {
    if (match[1] !== undefined) {
      const inner = match[1];
      const strRe = /\(((?:\\.|[^\\()])*)\)|(-?\d+(?:\.\d+)?)/g;
      let m2: RegExpExecArray | null;
      let chunk = "";
      while ((m2 = strRe.exec(inner)) !== null) {
        if (m2[1] !== undefined) {
          chunk += unescapePdfString(m2[1]);
        } else if (m2[2] !== undefined && Number(m2[2]) < -120) {
          chunk += " ";
        }
      }
      if (chunk.trim()) out.push(chunk);
    } else if (match[2] !== undefined) {
      const s = unescapePdfString(match[2]);
      if (s.trim()) out.push(s);
    }
  }

  return out
    .join(" ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+\n/g, "\n")
    .trim();
}
