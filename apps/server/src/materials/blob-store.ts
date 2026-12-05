import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";
import { extractTextFromPdfStream, segmentTextDocument, type ExtractedPageDraft } from "@hayzen/core";

const SHA256_RE = /^[a-f0-9]{64}$/;

export function resolveBlobPath(dataDir: string, sha256: string): string | null {
  if (!SHA256_RE.test(sha256)) return null;
  const full = join(dataDir, "blobs", sha256.slice(0, 2), sha256);
  return existsSync(full) ? full : null;
}

export function writeBlob(dataDir: string, bytes: Buffer): { sha256: string; byteSize: number; path: string } {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const dir = join(dataDir, "blobs", sha256.slice(0, 2));
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, sha256);
  if (!existsSync(filePath)) {
    writeFileSync(filePath, bytes);
  }
  return { sha256, byteSize: bytes.byteLength, path: filePath };
}

/**
 * Lightweight zero-native-dependency PDF text & page extractor.
 * Extracts text from uncompressed and FlateDecode PDF streams using Node's built-in `zlib`,
 * keeping Electron RAM low and avoiding native PDF binaries.
 */
function extractPdfPages(bytes: Buffer): { pageCount: number; pages: ExtractedPageDraft[] } {
  const latin1 = bytes.toString("latin1");
  // Estimate page count from PDF page dictionary objects (/Type /Page but not /Type /Pages)
  const pageMarkers = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  const detectedPages = pageMarkers?.length ?? 0;

  const streamTexts: string[] = [];
  let cursor = 0;
  const maxStreams = 240;

  while (streamTexts.length < maxStreams) {
    const startIdx = latin1.indexOf("stream", cursor);
    if (startIdx === -1) break;
    let bodyStart = startIdx + 6;
    if (latin1[bodyStart] === "\r" && latin1[bodyStart + 1] === "\n") bodyStart += 2;
    else if (latin1[bodyStart] === "\n" || latin1[bodyStart] === "\r") bodyStart += 1;

    const endIdx = latin1.indexOf("endstream", bodyStart);
    if (endIdx === -1) break;
    cursor = endIdx + 9;

    const headerLookback = latin1.slice(Math.max(0, startIdx - 400), startIdx);
    const isFlate = /\/FlateDecode\b/.test(headerLookback);
    const isImage = /\/Subtype\s*\/Image\b/.test(headerLookback);
    if (isImage) continue;

    const rawSlice = bytes.subarray(bodyStart, endIdx);
    let decodedText = "";
    if (isFlate) {
      try {
        decodedText = inflateSync(rawSlice).toString("latin1");
      } catch {
        try {
          decodedText = inflateRawSync(rawSlice).toString("latin1");
        } catch {
          continue;
        }
      }
    } else {
      decodedText = rawSlice.toString("latin1");
    }

    if (decodedText.includes("Tj") || decodedText.includes("TJ")) {
      const extracted = extractTextFromPdfStream(decodedText);
      if (extracted.length >= 2) streamTexts.push(extracted);
    }
  }

  const pageCount = Math.max(1, detectedPages, streamTexts.length);
  if (streamTexts.length === 0) {
    return {
      pageCount,
      pages: [
        {
          pageNumber: 1,
          heading: "Page 1",
          textContent: "(PDF cached — scanned or font-encoded pages can be viewed and annotated visually.)",
        },
      ],
    };
  }

  // Group streams evenly across detected page count when a PDF splits a page across multiple content streams
  const targetPages = detectedPages > 0 && detectedPages < streamTexts.length ? detectedPages : streamTexts.length;
  const pages: ExtractedPageDraft[] = [];
  const perPage = Math.ceil(streamTexts.length / targetPages);
  for (let p = 0; p < targetPages; p++) {
    const joined = streamTexts.slice(p * perPage, (p + 1) * perPage).join("\n").trim();
    const firstLine = joined.split(/\r?\n/)[0]?.trim().slice(0, 90);
    pages.push({
      pageNumber: p + 1,
      heading: firstLine || `Page ${p + 1}`,
      textContent: joined,
    });
  }
  return { pageCount: Math.max(pageCount, pages.length), pages };
}

export function extractDocumentPages(
  bytes: Buffer,
  mimeType: string,
  fileName: string,
): { pageCount: number; pages: ExtractedPageDraft[] } {
  const lowerMime = mimeType.toLowerCase();
  const lowerName = fileName.toLowerCase();

  if (lowerMime.includes("pdf") || lowerName.endsWith(".pdf")) {
    return extractPdfPages(bytes);
  }

  if (
    lowerMime.startsWith("text/") ||
    lowerMime.includes("json") ||
    lowerMime.includes("xml") ||
    /\.(md|markdown|txt|csv|ts|tsx|js|py|java|c|cpp|h|sql|tex|rst)$/i.test(lowerName)
  ) {
    const pages = segmentTextDocument(bytes.toString("utf8"));
    return { pageCount: Math.max(1, pages.length), pages };
  }

  return {
    pageCount: 1,
    pages: [{ pageNumber: 1, heading: fileName, textContent: "" }],
  };
}

/**
 * Authenticated HTTP byte-range file streaming (`Accept-Ranges: bytes`).
 * Allows Desktop PDF viewers and iPad PDFKit to stream 100+ MB files page-by-page with near-zero RAM.
 */
export function serveBlobHttpRange(
  req: IncomingMessage,
  res: ServerResponse,
  blobPath: string,
  mimeType: string,
  originHeader?: string,
): void {
  const stat = statSync(blobPath);
  const total = stat.size;
  const baseHeaders: Record<string, string | number> = {
    "content-type": mimeType || "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=31536000, immutable",
    ...(originHeader ? { "access-control-allow-origin": originHeader, vary: "Origin" } : {}),
  };

  if (req.method === "HEAD") {
    res.writeHead(200, { ...baseHeaders, "content-length": total });
    res.end();
    return;
  }

  const range = req.headers.range;
  if (range && range.startsWith("bytes=")) {
    const [rawStart, rawEnd] = range.slice(6).split("-");
    const start = rawStart ? Number(rawStart) : 0;
    const end = rawEnd ? Math.min(total - 1, Number(rawEnd)) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
      res.writeHead(416, { ...baseHeaders, "content-range": `bytes */${total}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...baseHeaders,
      "content-range": `bytes ${start}-${end}/${total}`,
      "content-length": end - start + 1,
    });
    createReadStream(blobPath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...baseHeaders, "content-length": total });
  createReadStream(blobPath).pipe(res);
}
