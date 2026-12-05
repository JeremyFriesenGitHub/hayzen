import { Dialog } from "@base-ui/react/dialog";
import { useNavigate } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarClock,
  CornerDownLeft,
  GraduationCap,
  Inbox,
  ListChecks,
  MessageSquare,
  Moon,
  PanelLeft,
  Plug,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Sun,
  SunMoon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cx, relativeTime } from "~/lib/format";
import { useHayzen, useNow, useUi } from "~/state/store";

interface Command {
  readonly id: string;
  readonly group: "Ask" | "Actions" | "Go to" | "Courses" | "Threads" | "Appearance";
  readonly label: string;
  readonly hint?: string | undefined;
  readonly icon: ReactNode;
  readonly keywords?: string;
  readonly run: () => void;
}

const GROUP_ORDER: ReadonlyArray<Command["group"]> = ["Ask", "Actions", "Go to", "Courses", "Threads", "Appearance"];

function score(cmd: Command, q: string): number {
  if (!q) return 1;
  const hay = `${cmd.label} ${cmd.keywords ?? ""} ${cmd.hint ?? ""}`.toLowerCase();
  const needle = q.toLowerCase().trim();
  if (hay.startsWith(needle)) return 3;
  if (cmd.label.toLowerCase().includes(needle)) return 2;
  // every word must appear somewhere
  return needle.split(/\s+/).every((w) => hay.includes(w)) ? 1 : 0;
}

export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, toggleSidebar, requestNewChat, setConnectOpen, setAddDialog } = useUi();
  const { semester, threads, syncAll, mode, updateSettings, settings } = useHayzen();
  const now = useNow();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Global shortcuts: Ctrl/⌘+K palette, Ctrl/⌘+B sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
      } else if (key === "b" && !e.shiftKey) {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen, setPaletteOpen, toggleSidebar]);

  useEffect(() => {
    if (paletteOpen) {
      setQuery("");
      setIndex(0);
    }
  }, [paletteOpen]);

  const commands = useMemo<Command[]>(() => {
    const close = () => setPaletteOpen(false);
    const go = (fn: () => void) => () => {
      close();
      fn();
    };
    const list: Command[] = [
      { id: "new-chat", group: "Actions", label: "New chat", icon: <SquarePen size={15} />, keywords: "thread conversation ask", run: go(() => { requestNewChat(); void navigate({ to: "/", search: {} }); }) },
      {
        id: "sync",
        group: "Actions",
        label: "Sync all platforms",
        hint: mode === "offline" ? "Desktop app only" : "Brightspace · SIS · Audit",
        icon: <RefreshCw size={15} />,
        keywords: "refresh brightspace banner university",
        run: go(() => void syncAll().catch(() => undefined)),
      },
      { id: "connect", group: "Actions", label: "Manage university connection", icon: <Plug size={15} />, keywords: "sso sign in brightspace sis audit", run: go(() => setConnectOpen(true)) },
      { id: "add-task", group: "Actions", label: "Add task", icon: <ListChecks size={15} />, keywords: "todo new", run: go(() => setAddDialog("task")) },
      ...((semester?.courses.length ?? 0) > 0
        ? [{ id: "add-assessment", group: "Actions" as const, label: "Add assessment", icon: <BookOpen size={15} />, keywords: "assignment exam quiz new", run: go(() => setAddDialog("assessment")) }]
        : []),
      { id: "toggle-sidebar", group: "Actions", label: "Toggle sidebar", hint: "Ctrl B", icon: <PanelLeft size={15} />, run: go(toggleSidebar) },
      { id: "nav-assistant", group: "Go to", label: "Assistant", icon: <MessageSquare size={15} />, keywords: "ai chat home", run: go(() => void navigate({ to: "/", search: {} })) },
      { id: "nav-today", group: "Go to", label: "Today", icon: <Sun size={15} />, keywords: "due next class", run: go(() => void navigate({ to: "/today" })) },
      { id: "nav-calendar", group: "Go to", label: "Schedule & Exams", icon: <CalendarClock size={15} />, keywords: "calendar timetable exam week", run: go(() => void navigate({ to: "/calendar" })) },
      { id: "nav-courses", group: "Go to", label: "Courses & Grades", icon: <BookOpen size={15} />, keywords: "grades simulator", run: go(() => void navigate({ to: "/courses" })) },
      { id: "nav-degree", group: "Go to", label: "Degree & Transcript", icon: <GraduationCap size={15} />, keywords: "cgpa gpa audit transcript program", run: go(() => void navigate({ to: "/degree" })) },
      { id: "nav-inbox", group: "Go to", label: "Inbox", icon: <Inbox size={15} />, keywords: "changes approve review", run: go(() => void navigate({ to: "/inbox", search: {} })) },
      { id: "nav-settings", group: "Go to", label: "Settings", icon: <Settings size={15} />, keywords: "providers ai mcp data", run: go(() => void navigate({ to: "/settings" })) },
    ];
    for (const c of semester?.courses ?? []) {
      list.push({
        id: `course-${c.id}`,
        group: "Courses",
        label: `${c.code} · ${c.name}`,
        icon: <BookOpen size={15} />,
        keywords: c.instructor ?? "",
        run: go(() => void navigate({ to: "/courses/$courseId", params: { courseId: c.id } })),
      });
    }
    for (const t of threads.slice(0, 30)) {
      list.push({
        id: `thread-${t.id}`,
        group: "Threads",
        label: t.title || "Untitled thread",
        hint: relativeTime(t.updatedAt, now),
        icon: <MessageSquare size={15} />,
        run: go(() => void navigate({ to: "/", search: { thread: t.id } })),
      });
    }
    const theme = settings?.theme === "paper" ? "light" : settings?.theme;
    const setTheme = (t: "dark" | "light" | "system") => go(() => void updateSettings({ theme: t }).catch(() => undefined));
    list.push(
      { id: "theme-dark", group: "Appearance", label: "Dark theme", hint: theme === "dark" ? "Current" : undefined, icon: <Moon size={15} />, keywords: "appearance", run: setTheme("dark") },
      { id: "theme-light", group: "Appearance", label: "Light theme", hint: theme === "light" ? "Current" : undefined, icon: <Sun size={15} />, keywords: "appearance", run: setTheme("light") },
      { id: "theme-system", group: "Appearance", label: "System theme", hint: theme === "system" ? "Current" : undefined, icon: <SunMoon size={15} />, keywords: "appearance auto", run: setTheme("system") },
    );
    return list;
  }, [semester?.courses, threads, now, mode, settings?.theme, navigate, requestNewChat, setConnectOpen, setAddDialog, setPaletteOpen, syncAll, toggleSidebar, updateSettings]);

  const results = useMemo(() => {
    const q = query.trim();
    const scored = commands
      .map((c) => ({ c, s: score(c, q) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => (q ? b.s - a.s : 0) || GROUP_ORDER.indexOf(a.c.group) - GROUP_ORDER.indexOf(b.c.group));
    const out: Command[] = [];
    if (q) {
      out.push({
        id: "ask",
        group: "Ask",
        label: `Ask Hayzen: “${q}”`,
        icon: <Sparkles size={15} />,
        run: () => {
          setPaletteOpen(false);
          void navigate({ to: "/", search: { q, send: true } });
        },
      });
    }
    let threadCount = 0;
    const limited = q ? scored.slice(0, 24) : scored.filter((x) => x.c.group !== "Threads" || threadCount++ < 6);
    // Keep grouping stable for display.
    const grouped = [...limited].sort((a, b) => GROUP_ORDER.indexOf(a.c.group) - GROUP_ORDER.indexOf(b.c.group) || (q ? b.s - a.s : 0));
    out.push(...grouped.map((x) => x.c));
    return out;
  }, [commands, query, navigate, setPaletteOpen]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      results[index]?.run();
    }
  };

  let lastGroup: string | null = null;

  return (
    <Dialog.Root open={paletteOpen} onOpenChange={setPaletteOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          aria-label="Command palette"
          className="popup fixed left-1/2 top-[14vh] z-50 flex max-h-[min(560px,72vh)] w-[min(640px,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden"
        >
          <div className="flex items-center gap-2.5 border-b border-line px-3.5">
            <Search size={15} className="flex-none text-fg-subtle" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Jump to a view, course or thread — or ask Hayzen…"
              aria-label="Search commands"
              className="h-12 min-w-0 flex-1 bg-transparent text-[0.875rem] outline-none placeholder:text-fg-subtle focus-visible:outline-none"
            />
            <kbd className="kbd">Esc</kbd>
          </div>
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox" aria-label="Commands">
            {results.length === 0 && <p className="px-3 py-6 text-center text-[0.8125rem] text-fg-subtle">No matches.</p>}
            {results.map((cmd, i) => {
              const header = cmd.group !== lastGroup ? cmd.group : null;
              lastGroup = cmd.group;
              return (
                <div key={cmd.id}>
                  {header && <div className="eyebrow px-2 pb-1 pt-2.5 text-[0.62rem]">{header}</div>}
                  <button
                    type="button"
                    role="option"
                    data-index={i}
                    aria-selected={i === index}
                    onMouseMove={() => setIndex(i)}
                    onClick={cmd.run}
                    className={cx("menu-item w-full text-left", cmd.group === "Ask" && "text-accent-ink")}
                  >
                    <span className={cx("flex-none", cmd.group === "Ask" ? "text-accent-ink" : "text-fg-subtle")}>{cmd.icon}</span>
                    <span className="min-w-0 flex-1 truncate">{cmd.label}</span>
                    {cmd.hint && <span className="nums flex-none text-[0.7rem] text-fg-subtle">{cmd.hint}</span>}
                    {i === index && <CornerDownLeft size={13} className="flex-none text-fg-subtle" />}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-3 border-t border-line px-3.5 py-2 text-[0.68rem] text-fg-subtle">
            <span className="flex items-center gap-1">
              <kbd className="kbd">↑</kbd>
              <kbd className="kbd">↓</kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd className="kbd">↵</kbd> run
            </span>
            <span className="ml-auto">Type a question to ask Hayzen</span>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
