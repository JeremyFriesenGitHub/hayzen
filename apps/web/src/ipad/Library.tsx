import type { Course, CourseMaterial } from "@hayzen/contracts";
import { organizeCourseMaterials } from "@hayzen/core";
import { ChevronRight, CloudDownload, FileText, Image as ImageIcon, Loader2, Search, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { COURSE_COLOR, cx } from "~/lib/format";

/** What the iPad can open and write on. Slides and docs still open on the desktop. */
export function isWritable(m: CourseMaterial): boolean {
  return m.mimeType === "application/pdf" || m.mimeType.startsWith("image/");
}

export function needsDownload(m: CourseMaterial): boolean {
  return !m.sha256 && (m.downloadState === "metadata" || m.downloadState === "error");
}

/**
 * The library drawer: classes first, because that's how a student looks for their notes. Each class
 * lists its files grouped the same way the desktop groups them.
 */
export function Library({
  courses,
  materials,
  activeId,
  downloading,
  onOpen,
  onClose,
  extraForCourse,
}: {
  readonly courses: ReadonlyArray<Course>;
  readonly materials: ReadonlyArray<CourseMaterial>;
  readonly activeId: string | null;
  readonly downloading: ReadonlySet<string>;
  readonly onOpen: (m: CourseMaterial) => void;
  readonly onClose: () => void;
  /** Rows a class shows above its files (its notebooks). */
  readonly extraForCourse?: ((course: Course | null) => ReactNode) | undefined;
}) {
  const [query, setQuery] = useState("");
  const activeCourse = materials.find((m) => m.id === activeId)?.courseId;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(activeCourse ? [activeCourse] : []));
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const q = query.trim().toLowerCase();
  const byCourse = useMemo(() => {
    const map = new Map<string, CourseMaterial[]>();
    for (const m of materials) {
      if (q && !`${m.title} ${m.fileName} ${m.modulePath}`.toLowerCase().includes(q)) continue;
      const key = m.courseId ?? "";
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    return map;
  }, [materials, q]);

  const sections: Array<{ readonly id: string; readonly course: Course | null }> = courses.map((c) => ({ id: c.id, course: c }));
  if (byCourse.has("")) sections.push({ id: "", course: null });

  return (
    <aside className="hz-safe-top flex h-full w-[min(22rem,88vw)] flex-col border-r border-border bg-background shadow-2xl">
      <div className="flex h-12 flex-none items-center gap-2 px-3">
        <h2 className="flex-1 text-[0.95rem] font-semibold tracking-tight">Library</h2>
        <button type="button" onClick={onClose} aria-label="Close library" className="grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent">
          <X className="size-4.5" />
        </button>
      </div>
      <label className="mx-3 mb-2 flex h-9 flex-none items-center gap-2 rounded-lg bg-muted/70 px-2.5 text-sm">
        <Search className="size-4 text-muted-foreground" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search files" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground" />
      </label>
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-6">
        {sections.map(({ id, course }) => {
          const files = byCourse.get(id) ?? [];
          const extra = extraForCourse?.(course);
          if (q && files.length === 0) return null;
          const expanded = open.has(id) || Boolean(q);
          const color = course ? COURSE_COLOR[course.color] : null;
          return (
            <section key={id || "none"} className="mt-1">
              <button
                type="button"
                onClick={() => toggle(id)}
                aria-expanded={expanded}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-left hover:bg-accent/70"
              >
                <span aria-hidden className={cx("h-6 w-1 flex-none rounded-full", color ? color.bar : "bg-muted-foreground/40")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[0.8rem] font-semibold tracking-tight">{course?.code ?? "Other files"}</span>
                  {course && <span className="block truncate text-xs text-muted-foreground">{course.name}</span>}
                </span>
                <ChevronRight className={cx("size-4 flex-none text-muted-foreground transition-transform", expanded && "rotate-90")} />
              </button>
              {expanded && (
                <div className="mb-2 ml-3.5 border-l border-border/70 pl-2">
                  {extra}
                  {organizeCourseMaterials(files, { mode: "category", courseCode: course?.code }).map((group) => (
                    <div key={group.id} className="mt-1.5">
                      <p className="px-2 py-1 text-[0.68rem] font-medium uppercase tracking-wide text-muted-foreground/80">{group.label}</p>
                      {group.items.map((m) => (
                        <FileRow key={m.id} material={m} active={m.id === activeId} downloading={downloading.has(m.id)} onOpen={() => onOpen(m)} />
                      ))}
                    </div>
                  ))}
                  {files.length === 0 && !extra && <p className="px-2 py-2 text-xs text-muted-foreground">No files from this class yet.</p>}
                </div>
              )}
            </section>
          );
        })}
      </nav>
    </aside>
  );
}

function FileRow({ material: m, active, downloading, onOpen }: { readonly material: CourseMaterial; readonly active: boolean; readonly downloading: boolean; readonly onOpen: () => void }) {
  const writable = isWritable(m);
  const Icon = m.mimeType.startsWith("image/") ? ImageIcon : FileText;
  return (
    <button
      type="button"
      disabled={!writable}
      onClick={onOpen}
      title={writable ? m.title : "Open this file on your computer"}
      className={cx(
        "flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[0.84rem] disabled:cursor-default disabled:opacity-45",
        active ? "bg-primary/12 text-foreground" : "hover:bg-accent/70",
      )}
    >
      <Icon className="size-4 flex-none text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{m.title}</span>
      {downloading ? (
        <Loader2 className="size-3.5 flex-none animate-spin text-muted-foreground" />
      ) : (
        writable && needsDownload(m) && <CloudDownload className="size-3.5 flex-none text-muted-foreground" aria-label="Downloads when opened" />
      )}
    </button>
  );
}
