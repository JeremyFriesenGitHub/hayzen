import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnnotationOp, CourseId, MaterialId } from "@hayzen/contracts";
import { CURRENT_SCHEMA_VERSION } from "../db/schema.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { cleanupTempDirs, makeTempDir, startTestServer } from "../test-support.js";
import { resolveBlobPath } from "./blob-store.js";
import { importLocalMaterial, parseBrightspaceContentToc } from "./service.js";

afterEach(() => {
  vi.useRealTimers();
  cleanupTempDirs();
});

const BPLUS = "mat_demo_bplustree" as MaterialId;
const FSM = "mat_demo_fsm" as MaterialId;

/** Minimal valid-enough 2-page PDF whose content streams are FlateDecode-compressed. */
function buildSyntheticPdf(pageTexts: ReadonlyArray<string>): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const kids = pageTexts.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  parts.push(Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"));
  parts.push(Buffer.from(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageTexts.length} >>\nendobj\n`, "latin1"));
  pageTexts.forEach((text, i) => {
    const pageObj = 3 + i * 2;
    const contentObj = pageObj + 1;
    const compressed = deflateSync(Buffer.from(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`, "latin1"));
    parts.push(Buffer.from(`${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${contentObj} 0 R >>\nendobj\n`, "latin1"));
    parts.push(Buffer.from(`${contentObj} 0 obj\n<< /Length ${compressed.byteLength} /Filter /FlateDecode >>\nstream\n`, "latin1"));
    parts.push(compressed);
    parts.push(Buffer.from("\nendstream\nendobj\n", "latin1"));
  });
  parts.push(Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1"));
  return Buffer.concat(parts);
}

describe("SQLite v3 materials schema & demo study data", () => {
  it("migrates every database to the current schema version with FTS5 + annotation op tables", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    await store.getSemester();
    await store.close();

    expect(CURRENT_SCHEMA_VERSION).toBe(3);
    for (const file of ["config.db", "demo.db"]) {
      const db = new DatabaseSync(join(dir, file));
      try {
        const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
        expect(user_version).toBe(CURRENT_SCHEMA_VERSION);
        const names = (db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table')").all() as Array<{ name: string }>).map(
          (r) => r.name,
        );
        for (const table of ["materials", "material_pages", "material_chunks_fts", "annotations", "annotation_ops", "flashcards"]) {
          expect(names).toContain(table);
        }
        const fts = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'material_chunks_fts'").get() as { sql: string };
        expect(fts.sql.toLowerCase()).toContain("fts5");
      } finally {
        db.close();
      }
    }
    // Real student data file is never created by a demo-only session.
    expect(existsSync(join(dir, "hayzen.db"))).toBe(false);
  });

  it("seeds demo materials, annotations, and flashcards exactly once", async () => {
    const dir = makeTempDir();
    let store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const materials = await store.listMaterials();
      expect(materials.map((m) => m.id).sort()).toEqual([BPLUS, FSM]);
      expect(materials.every((m) => m.downloadState === "indexed" && m.pageCount >= 1)).toBe(true);
      expect((await store.listAnnotations()).map((a) => a.tag).sort()).toEqual(["confused", "exam"]);
      expect(await store.listFlashcards({ dueOnly: false })).toHaveLength(3);
    } finally {
      await store.close();
    }

    // Reopening does not duplicate seed rows.
    store = createSqliteSemesterStore({ dataDir: dir });
    try {
      expect(await store.listMaterials()).toHaveLength(2);
      expect(await store.listFlashcards({ dueOnly: false })).toHaveLength(3);
    } finally {
      await store.close();
    }
  });
});

describe("importLocalMaterial", () => {
  it("imports Markdown into pages + content-addressed blob storage and dedupes by SHA-256", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const courseId = (await store.getSemester()).courses[0]!.id;
      const md = "# Graph Algorithms\n\n## Dijkstra\nRelax every outgoing edge using a binary heap priority queue.\n\n## Bellman-Ford\nHandles negative edge weights in O(VE).";
      const first = await importLocalMaterial(dir, store, {
        courseId,
        fileName: "graphs.md",
        mimeType: "application/octet-stream",
        content: md,
        isBase64: false,
      });
      expect(first.mimeType).toBe("text/markdown");
      expect(first.sourceKind).toBe("local_import");
      expect(first.title).toBe("graphs");
      expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(first.byteSize).toBe(Buffer.byteLength(md));
      const blobPath = resolveBlobPath(dir, first.sha256!);
      expect(blobPath).not.toBeNull();
      expect(readFileSync(blobPath!, "utf8")).toBe(md);

      const pages = await store.readMaterialPages(first.id, 1, 10);
      expect(pages.map((p) => p.textContent).join("\n")).toContain("binary heap");

      const again = await importLocalMaterial(dir, store, {
        courseId,
        fileName: "graphs-copy.md",
        mimeType: "text/markdown",
        content: Buffer.from(md).toString("base64"),
      });
      expect(again.id).toBe(first.id);
      expect((await store.listMaterials(courseId)).filter((m) => m.sha256 === first.sha256)).toHaveLength(1);

      await expect(
        importLocalMaterial(dir, store, { fileName: "empty.md", mimeType: "text/markdown", content: "", isBase64: false }),
      ).rejects.toMatchObject({ code: "Invalid" });
    } finally {
      await store.close();
    }
  });

  it("extracts per-page text from a synthetic FlateDecode PDF and indexes it for search", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const pdf = buildSyntheticPdf(["Kruskal minimum spanning forest", "Tarjan strongly connected components"]);
      const mat = await importLocalMaterial(dir, store, {
        fileName: "graphs-week7.pdf",
        mimeType: "application/pdf",
        content: pdf.toString("base64"),
      });
      expect(mat.mimeType).toBe("application/pdf");
      expect(mat.pageCount).toBe(2);
      const pages = await store.readMaterialPages(mat.id, 1, 2);
      expect(pages).toHaveLength(2);
      expect(pages[0]!.textContent).toContain("Kruskal minimum spanning forest");
      expect(pages[1]!.textContent).toContain("Tarjan strongly connected components");

      const hits = await store.searchMaterials({ query: "Tarjan" });
      expect(hits[0]).toMatchObject({ materialId: mat.id, pageNumber: 2 });
    } finally {
      await store.close();
    }
  });
});

describe("FTS5 BM25 searchMaterials", () => {
  it("ranks relevant passages first and honours course/material filters", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const semester = await store.getSemester();
      const [comp, sysc] = semester.courses;

      const hits = await store.searchMaterials({ query: "internal node split push up" });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]!.materialId).toBe(BPLUS);
      expect(hits[0]!.snippet).toMatch(/\[/);
      expect(typeof hits[0]!.score).toBe("number");

      const holdTime = await store.searchMaterials({ query: "hold time" });
      expect(holdTime[0]!.materialId).toBe(FSM);

      expect(await store.searchMaterials({ query: "hold time", courseId: comp!.id })).toEqual([]);
      expect((await store.searchMaterials({ query: "hold time", courseId: sysc!.id }))[0]!.materialId).toBe(FSM);
      expect(await store.searchMaterials({ query: "hold", materialId: BPLUS })).toEqual([]);
      expect(await store.searchMaterials({ query: "a ? !" })).toEqual([]);
      expect((await store.searchMaterials({ query: "tree", limit: 1 })).length).toBeLessThanOrEqual(1);
    } finally {
      await store.close();
    }
  });
});

describe("annotations & monotonic annotation_ops", () => {
  it("assigns increasing seqs, supports sinceSeq catch-up, and pushes ops live to subscribers", async () => {
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    const live: AnnotationOp[] = [];
    const unsubscribe = store.subscribeAnnotations((op) => live.push(op));
    try {
      const baseline = await store.listAnnotationOps(0);
      const baseSeq = baseline.at(-1)?.seq ?? 0;

      const a = await store.upsertAnnotation({
        materialId: BPLUS,
        pageNumber: 1,
        kind: "highlight",
        color: "yellow",
        tag: "key",
        quote: "copy up",
        deviceId: "ipad-1",
      });
      const b = await store.upsertAnnotation({ materialId: FSM, pageNumber: 1, kind: "note", comment: "Mealy is faster" });
      const edited = await store.upsertAnnotation({
        id: a.annotation.id,
        materialId: BPLUS,
        pageNumber: 1,
        kind: "highlight",
        tag: "exam",
        quote: "copy up",
        deviceId: "ipad-1",
      });
      const removed = await store.deleteAnnotation(b.annotation.id, "ipad-1");

      expect(edited.annotation.id).toBe(a.annotation.id);
      expect(edited.annotation.tag).toBe("exam");
      expect(removed.deleted).toBe(true);
      expect(removed.op?.opType).toBe("delete");

      const seqs = [a.op.seq, b.op.seq, edited.op.seq, removed.op!.seq];
      expect(seqs[0]).toBeGreaterThan(baseSeq);
      for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]!);
      expect(a.op.deviceId).toBe("ipad-1");
      expect(b.op.deviceId).toBe("desktop");

      // Live push arrives in commit order.
      expect(live.map((op) => op.seq)).toEqual(seqs);

      // Catch-up after the first op returns only later ops; material filter applies.
      expect((await store.listAnnotationOps(a.op.seq)).map((op) => op.seq)).toEqual(seqs.slice(1));
      expect((await store.listAnnotationOps(baseSeq, BPLUS)).map((op) => op.opId)).toEqual([a.op.opId, edited.op.opId]);

      expect((await store.listAnnotations({ materialId: FSM })).some((x) => x.id === b.annotation.id)).toBe(false);
      expect(await store.deleteAnnotation(b.annotation.id)).toMatchObject({ deleted: false });

      unsubscribe();
      await store.upsertAnnotation({ materialId: FSM, pageNumber: 1, kind: "note", comment: "after unsubscribe" });
      expect(live).toHaveLength(4);
    } finally {
      unsubscribe();
      await store.close();
    }
  });
});

describe("flashcards & FSRS", () => {
  it("creates cards and schedules reviews deterministically for a fixed clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T15:00:00.000Z"));
    const dir = makeTempDir();
    const store = createSqliteSemesterStore({ dataDir: dir });
    try {
      const courseId = (await store.getSemester()).courses[0]!.id as CourseId;
      const created = await store.createFlashcards([
        { courseId, materialId: BPLUS, pageNumber: 1, front: "  Leaf split?  ", back: "Copy up", tags: ["btree"] },
        { courseId, materialId: BPLUS, pageNumber: 1, front: "Leaf split?", back: "Copy up", tags: ["btree"] },
        { courseId, front: "Internal split?", back: "Push up" },
      ]);
      expect(created).toHaveLength(3);
      expect(created[0]!.front).toBe("Leaf split?");
      expect(created.every((c) => c.state === "new" && c.reps === 0 && c.dueAt === "2026-10-01T15:00:00.000Z")).toBe(true);

      const goodA = await store.reviewFlashcard(created[0]!.id, 3);
      const goodB = await store.reviewFlashcard(created[1]!.id, 3);
      const strip = (c: typeof goodA) => ({
        state: c.state,
        stability: c.stability,
        difficulty: c.difficulty,
        dueAt: c.dueAt,
        reps: c.reps,
        lapses: c.lapses,
        lastReviewedAt: c.lastReviewedAt,
      });
      expect(strip(goodA)).toEqual(strip(goodB));
      expect(goodA.reps).toBe(1);
      expect(goodA.state).not.toBe("new");
      expect(goodA.lastReviewedAt).toBe("2026-10-01T15:00:00.000Z");
      expect(Date.parse(goodA.dueAt)).toBeGreaterThan(Date.parse("2026-10-01T15:00:00.000Z"));

      const again = await store.reviewFlashcard(created[2]!.id, 1);
      expect(Date.parse(again.dueAt)).toBeLessThan(Date.parse(goodA.dueAt));

      // Reviewed cards leave the due queue; the never-reviewed demo cards remain due.
      const due = await store.listFlashcards({ dueOnly: true });
      expect(due.some((c) => c.id === goodA.id)).toBe(false);
      expect(due.filter((c) => c.id.startsWith("fc_demo_"))).toHaveLength(3);
      expect(await store.listFlashcards({ courseId, materialId: BPLUS, dueOnly: false })).toHaveLength(4);

      await expect(store.reviewFlashcard("fc_missing" as never, 3)).rejects.toMatchObject({ code: "NotFound" });
      expect(await store.deleteFlashcard(created[2]!.id)).toBe(true);
      expect(await store.deleteFlashcard(created[2]!.id)).toBe(false);
    } finally {
      await store.close();
    }
  });
});

describe("parseBrightspaceContentToc", () => {
  it("walks nested modules, skips hidden items, non-files, video/zip binaries, and duplicates", () => {
    const toc = {
      Modules: [
        {
          Title: "Week 1",
          Topics: [
            { TopicId: 11, Title: "Course Outline", Url: "/content/enforced/1-COMP/Outline%20F26.pdf", TopicType: 1, LastModifiedDate: "2026-09-02T10:00:00Z" },
            { TopicId: 12, Title: "Hidden draft", Url: "/content/enforced/1-COMP/draft.pdf", TopicType: 1, IsHidden: true },
            { TopicId: 13, Title: "Lecture recording", Url: "/content/enforced/1-COMP/lec1.mp4", TopicType: 1 },
            { TopicId: 14, Title: "External link", Url: "https://example.edu/page", TopicType: 3, TypeIdentifier: "Link" },
            { TopicId: 15, Title: "Starter code", Url: "/content/enforced/1-COMP/starter.zip", TypeIdentifier: "File" },
          ],
          Modules: [
            {
              Title: "Slides",
              Topics: [
                { TopicId: 21, Title: "  Lecture 1 Slides ", Url: "/content/enforced/1-COMP/L01.pptx?ou=1", TypeIdentifier: "File" },
                { TopicId: 11, Title: "Outline (duplicate link)", Url: "/content/enforced/1-COMP/Outline%20F26.pdf", TopicType: 1 },
              ],
            },
          ],
        },
        { Title: "Instructor only", IsHidden: true, Topics: [{ TopicId: 31, Title: "Answer key", Url: "/x/key.pdf", TopicType: 1 }] },
        { Title: "Bad topics", Topics: [{ Title: "no id", Url: "/x/a.pdf", TopicType: 1 }] },
      ],
    };

    const observedAt = "2026-09-10T00:00:00.000Z";
    const mats = parseBrightspaceContentToc(toc, "crs_comp" as CourseId, "123456", observedAt);
    expect(mats.map((m) => m.id)).toEqual(["mat_bs_123456_11", "mat_bs_123456_21"]);

    const [outline, slides] = mats;
    expect(outline).toMatchObject({
      courseId: "crs_comp",
      sourceKind: "brightspace_content",
      modulePath: "Week 1",
      title: "Course Outline",
      fileName: "Outline F26.pdf",
      mimeType: "application/pdf",
      downloadState: "metadata",
      remoteOrgUnitId: "123456",
      remoteTopicId: "11",
      createdAt: observedAt,
      updatedAt: "2026-09-02T10:00:00Z",
    });
    expect(slides).toMatchObject({
      modulePath: "Week 1 / Slides",
      title: "Lecture 1 Slides",
      fileName: "L01.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      updatedAt: observedAt,
    });

    expect(parseBrightspaceContentToc(null, "crs" as CourseId, "1", observedAt)).toEqual([]);
    expect(parseBrightspaceContentToc({ Modules: "nope" }, "crs" as CourseId, "1", observedAt)).toEqual([]);
  });
});

describe("GET /files/:sha256 byte-range streaming", () => {
  it("serves 200 full, 206 partial, 416 unsatisfiable, and 401 without a valid token", async () => {
    const server = await startTestServer();
    try {
      const body = "0123456789abcdefghijklmnopqrstuvwxyz";
      const mat = await importLocalMaterial(server.dir, server.store, {
        fileName: "range.txt",
        mimeType: "text/plain",
        content: body,
        isBase64: false,
      });
      const url = `${server.rpc.httpUrl}/files/${mat.sha256}`;
      const auth = { authorization: `Bearer ${server.rpc.token}` };

      const full = await fetch(url, { headers: auth });
      expect(full.status).toBe(200);
      expect(full.headers.get("accept-ranges")).toBe("bytes");
      expect(full.headers.get("content-type")).toBe("text/plain");
      expect(await full.text()).toBe(body);

      const partial = await fetch(url, { headers: { ...auth, range: "bytes=10-15" } });
      expect(partial.status).toBe(206);
      expect(partial.headers.get("content-range")).toBe(`bytes 10-15/${body.length}`);
      expect(await partial.text()).toBe("abcdef");

      const openEnded = await fetch(`${url}?token=${server.rpc.token}`, { headers: { range: "bytes=30-" } });
      expect(openEnded.status).toBe(206);
      expect(await openEnded.text()).toBe("uvwxyz");

      const unsatisfiable = await fetch(url, { headers: { ...auth, range: "bytes=999-1000" } });
      expect(unsatisfiable.status).toBe(416);
      expect(unsatisfiable.headers.get("content-range")).toBe(`bytes */${body.length}`);
      await unsatisfiable.arrayBuffer();

      const head = await fetch(url, { method: "HEAD", headers: auth });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe(String(body.length));

      for (const headers of [{}, { authorization: "Bearer wrong-token" }]) {
        const denied = await fetch(url, { headers });
        expect(denied.status).toBe(401);
        await denied.arrayBuffer();
      }

      const notFound = await fetch(`${server.rpc.httpUrl}/files/${"0".repeat(64)}`, { headers: auth });
      expect(notFound.status).toBe(404);
      const traversal = await fetch(`${server.rpc.httpUrl}/files/..%2Fconfig.db`, { headers: auth });
      expect(traversal.status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
