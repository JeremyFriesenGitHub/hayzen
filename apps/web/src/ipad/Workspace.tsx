import type { Course, CourseMaterial, NoteFolder, NotebookPaper } from "@hayzen/contracts";
import { BookOpen, PanelLeft } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { COURSE_COLOR, cx } from "~/lib/format";
import { errorMessage, type LiveRpcClient, type TransportStatus } from "~/rpc/client";
import { AnnotationSync, useAnnotations, usePendingCount } from "./annotations";
import { useInkActions } from "./inkActions";
import { DEFAULT_TOOL, type Tool } from "./InkSurface";
import { PEN_COLORS, PEN_WIDTHS } from "./ink";
import { isWritable, Library, needsDownload } from "./Library";
import { MaterialDocument, NotebookDocument, Notice } from "./MaterialDocument";
import { NoteSheet, type NoteDraft } from "./NoteSheet";
import type { PageStackHandle } from "./PageStack";
import { Toolbar } from "./Toolbar";

const OPEN_KEY = "hayzen.ipad.open";
const FINGER_KEY = "hayzen.ipad.fingerDraws";

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function useStatus(transport: LiveRpcClient): TransportStatus {
  const [status, setStatus] = useState(transport.status);
  useEffect(() => transport.onStatus(setStatus), [transport]);
  return status;
}

export function Workspace({ transport }: { readonly transport: LiveRpcClient }) {
  const status = useStatus(transport);
  const sync = useMemo(() => new AnnotationSync(transport), [transport]);
  const pending = usePendingCount(sync);

  // ── Semester + files ──
  const [courses, setCourses] = useState<ReadonlyArray<Course>>([]);
  const [materials, setMaterials] = useState<ReadonlyArray<CourseMaterial>>([]);
  const [folders, setFolders] = useState<ReadonlyArray<NoteFolder>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [semester, list, folderList] = await Promise.all([
        transport.call("semester.get"),
        transport.call("materials.list", {}),
        transport.call("folders.list", {}),
      ]);
      setCourses(semester.courses);
      setMaterials(list);
      setFolders(folderList);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [transport]);
  useEffect(() => {
    void reload();
    return transport.subscribe("semester.subscribe", {}, () => void reload());
  }, [transport, reload]);

  // ── What's open ──
  const [openId, setOpenId] = useState<string | null>(() => readPref(OPEN_KEY));
  const [libraryOpen, setLibraryOpen] = useState(() => !readPref(OPEN_KEY));
  const [page, setPage] = useState(1);
  const [downloading, setDownloading] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const material = materials.find((m) => m.id === openId) ?? null;
  const course = courses.find((c) => c.id === material?.courseId);
  const annotations = useAnnotations(sync, material?.id ?? null);
  const stack = useRef<PageStackHandle | null>(null);

  const open = async (m: CourseMaterial) => {
    setActionError(null);
    if (needsDownload(m)) {
      setDownloading((s) => new Set(s).add(m.id));
      try {
        const fresh = await transport.call("materials.download", { id: m.id });
        setMaterials((list) => list.map((x) => (x.id === fresh.id ? fresh : x)));
      } catch (err) {
        setActionError(`${m.title}: ${errorMessage(err)}`);
        return;
      } finally {
        setDownloading((s) => {
          const next = new Set(s);
          next.delete(m.id);
          return next;
        });
      }
    }
    setOpenId(m.id);
    setPage(1);
    writePref(OPEN_KEY, m.id);
    setLibraryOpen(false);
  };

  const replaceMaterial = (fresh: CourseMaterial) => setMaterials((list) => (list.some((x) => x.id === fresh.id) ? list.map((x) => (x.id === fresh.id ? fresh : x)) : [fresh, ...list]));

  // ── Notebooks and folders ──
  const [sheet, setSheet] = useState<NoteDraft | null>(null);
  const saveDraft = async (d: NoteDraft) => {
    if (d.kind === "folder") {
      const saved = await transport.call("folders.save", { ...(d.id ? { id: d.id } : {}), name: d.name, ...(d.courseId ? { courseId: d.courseId } : {}) });
      setFolders((list) => [saved, ...list.filter((f) => f.id !== saved.id)]);
      return;
    }
    if (d.id) {
      replaceMaterial(await transport.call("notebooks.update", { id: d.id, title: d.title, courseId: d.courseId ?? null, folderId: d.folderId ?? null }));
      return;
    }
    const created = await transport.call("notebooks.create", {
      title: d.title,
      paper: d.paper,
      ...(d.courseId ? { courseId: d.courseId } : {}),
      ...(d.folderId ? { folderId: d.folderId } : {}),
    });
    replaceMaterial(created);
    void open(created);
  };
  const deleteDraft = async (d: NoteDraft) => {
    if (!d.id) return;
    if (d.kind === "folder") {
      await transport.call("folders.delete", { id: d.id });
      setFolders((list) => list.filter((f) => f.id !== d.id));
      await reload();
      return;
    }
    await transport.call("notebooks.delete", { id: d.id });
    setMaterials((list) => list.filter((m) => m.id !== d.id));
    if (openId === d.id) {
      setOpenId(null);
      writePref(OPEN_KEY, null);
    }
  };
  const addPage = async (notebook: CourseMaterial, paper: NotebookPaper) => {
    setActionError(null);
    const pages = [...(notebook.notebook?.pages ?? []), { paper }];
    try {
      replaceMaterial(await transport.call("notebooks.update", { id: notebook.id, pages }));
      requestAnimationFrame(() => stack.current?.scrollToPage(pages.length));
    } catch (err) {
      setActionError(`Couldn't add a page: ${errorMessage(err)}`);
    }
  };

  // Follow-Me: the desktop's "Follow iPad" opens the same page.
  useEffect(() => {
    if (!material || status.kind !== "open") return;
    const t = setTimeout(() => {
      void transport.httpJson?.("/cursors", { method: "POST", body: { materialId: material.id, pageNumber: page } }).catch(() => undefined);
    }, 350);
    return () => clearTimeout(t);
  }, [material, page, status.kind, transport]);

  // ── Tools ──
  const [tool, setTool] = useState<Tool>(DEFAULT_TOOL);
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0]);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1]);
  const [highlighter, setHighlighter] = useState(0);
  const [fingerDraws, setFingerDraws] = useState(() => readPref(FINGER_KEY) === "1");
  const ink = useInkActions(sync);

  const fileUrl = material?.sha256 ? transport.fileUrl(material.sha256) : null;
  const handleRef = useCallback((h: PageStackHandle | null) => {
    stack.current = h;
  }, []);

  let body: ReactNode;
  if (!material) {
    body = (
      <Notice>
        <span className="flex flex-col items-center gap-3 text-center">
          <BookOpen className="size-6" />
          {loadError ?? "Open a lecture or notebook from the library."}
        </span>
      </Notice>
    );
  } else if (material.sourceKind === "notebook" && material.notebook) {
    body = (
      <NotebookDocument
        key={material.id}
        pages={material.notebook.pages}
        onAddPage={(paper) => void addPage(material, paper)}
        annotations={annotations}
        tool={tool}
        fingerDraws={fingerDraws}
        onStroke={(n, s) => ink.stroke(material, n, s)}
        onErase={ink.erase}
        onVisiblePage={setPage}
        handleRef={handleRef}
      />
    );
  } else if (!isWritable(material) || !fileUrl) {
    body = <Notice>{needsDownload(material) ? "This file isn't downloaded yet." : "Open this file on your computer."}</Notice>;
  } else {
    body = (
      <MaterialDocument
        key={material.id}
        material={material}
        fileUrl={fileUrl}
        annotations={annotations}
        tool={tool}
        fingerDraws={fingerDraws}
        onStroke={(n, s) => ink.stroke(material, n, s)}
        onErase={ink.erase}
        onVisiblePage={setPage}
        handleRef={handleRef}
      />
    );
  }

  const pageCount = material?.pageCount ?? 0;
  const color = course ? COURSE_COLOR[course.color] : null;

  return (
    <div className="relative flex h-full flex-col bg-background text-foreground">
      <header className="hz-safe-top z-30 flex-none border-b border-border/70 bg-background/95 backdrop-blur">
        <div className="flex h-14 items-center gap-2 px-2">
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            aria-label="Library"
            className="grid size-10 flex-none cursor-pointer place-items-center rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <PanelLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            {material && (
              <>
                <p className="truncate text-[0.9rem] font-medium leading-tight">{material.title}</p>
                <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                  {course && <span className={cx("font-mono font-medium", color?.text)}>{course.code}</span>}
                  <span className="tabular-nums">
                    Page {page}
                    {pageCount > 0 ? ` of ${pageCount}` : ""}
                  </span>
                </p>
              </>
            )}
          </div>
          {material && (
            <Toolbar
              tool={tool}
              onTool={setTool}
              penColor={penColor}
              penWidth={penWidth}
              highlighter={highlighter}
              onPen={(c, w) => {
                setPenColor(c);
                setPenWidth(w);
                setTool({ kind: "pen", color: c, width: w });
              }}
              onHighlighter={(i) => {
                setHighlighter(i);
                setTool({ kind: "highlighter", index: i });
              }}
              fingerDraws={fingerDraws}
              onFingerDraws={(on) => {
                setFingerDraws(on);
                writePref(FINGER_KEY, on ? "1" : "0");
              }}
              canUndo={ink.canUndo}
              canRedo={ink.canRedo}
              onUndo={ink.undo}
              onRedo={ink.redo}
            />
          )}
          <ConnectionDot status={status} pending={pending} />
        </div>
        {actionError && (
          <p className="border-t border-border/70 bg-error-surface px-4 py-1.5 text-xs text-destructive-foreground" role="alert">
            {actionError}
          </p>
        )}
      </header>

      {body}

      {libraryOpen && (
        <div className="absolute inset-0 z-40 flex">
          <Library
            courses={courses}
            materials={materials}
            folders={folders}
            activeId={openId}
            downloading={downloading}
            onOpen={(m) => void open(m)}
            onClose={() => setLibraryOpen(false)}
            onNewNotebook={(courseId, folderId) =>
              setSheet({ kind: "notebook", title: `${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })} notes`, courseId, folderId, paper: "lined" })
            }
            onNewFolder={(courseId) => setSheet({ kind: "folder", name: "", courseId })}
            onEditNotebook={(m) => setSheet({ kind: "notebook", id: m.id, title: m.title, courseId: m.courseId, folderId: m.folderId, paper: "lined" })}
            onEditFolder={(f) => setSheet({ kind: "folder", id: f.id, name: f.name, courseId: f.courseId })}
          />
          <button type="button" aria-label="Close library" className="flex-1 cursor-default bg-black/25" onClick={() => setLibraryOpen(false)} />
        </div>
      )}

      {sheet && <NoteSheet draft={sheet} courses={courses} folders={folders} onSave={saveDraft} onDelete={deleteDraft} onClose={() => setSheet(null)} />}
    </div>
  );
}

function ConnectionDot({ status, pending }: { readonly status: TransportStatus; readonly pending: number }) {
  const online = status.kind === "open";
  const label = online
    ? pending > 0
      ? `Syncing ${pending}…`
      : "Synced with your computer"
    : `Not connected to your computer${pending > 0 ? ` · ${pending} waiting` : ""}`;
  return (
    <span className="flex flex-none items-center gap-1.5 px-2 text-xs text-muted-foreground" title={label} role="status" aria-label={label}>
      <span className={cx("size-2 rounded-full", online ? (pending > 0 ? "bg-amber-400" : "bg-emerald-500") : "bg-red-500")} />
      {!online && <span className="hidden sm:inline">{pending > 0 ? `Offline · ${pending}` : "Offline"}</span>}
    </span>
  );
}
