import type { ThreadId } from "@hayzen/contracts";
import { getUniversity } from "@hayzen/core";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarClock,
  GraduationCap,
  Inbox,
  MessageSquare,
  PanelLeftClose,
  RefreshCw,
  Search,
  Settings,
  SquarePen,
  Sun,
  Trash2,
  WifiOff,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { CONNECTION_WORD, lastSyncAt, overallState, PROVIDER_LABEL, PROVIDER_ORDER, connectionOf, stateDot } from "~/lib/connections";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useUi } from "~/state/store";
import { MOD_KEY } from "./bits";

type NavPath = "/" | "/today" | "/calendar" | "/courses" | "/degree" | "/inbox";

export const NAV: ReadonlyArray<{ readonly to: NavPath; readonly label: string; readonly icon: ReactNode }> = [
  { to: "/", label: "Assistant", icon: <MessageSquare size={15} /> },
  { to: "/today", label: "Today", icon: <Sun size={15} /> },
  { to: "/calendar", label: "Schedule & Exams", icon: <CalendarClock size={15} /> },
  { to: "/courses", label: "Courses & Grades", icon: <BookOpen size={15} /> },
  { to: "/degree", label: "Degree & Transcript", icon: <GraduationCap size={15} /> },
  { to: "/inbox", label: "Inbox", icon: <Inbox size={15} /> },
];

const ROW =
  "group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[0.8125rem] text-fg-muted transition-colors hover:bg-hover hover:text-fg";
const ROW_ACTIVE = "!bg-sidebar-row !text-fg font-medium shadow-[0_0_0_1px_var(--line)]";

function closeOnNarrow(setSidebarOpen: (o: boolean) => void) {
  if (typeof window !== "undefined" && window.innerWidth < 768) setSidebarOpen(false);
}

function InboxBadge() {
  const { semester } = useHayzen();
  const count = semester?.changes.filter((c) => c.status === "pending").length ?? 0;
  if (count === 0) return null;
  return (
    <span className="nums ml-auto inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1.5 text-[0.65rem] font-semibold text-accent-fg" aria-label={`${count} pending`}>
      {count}
    </span>
  );
}

function ThreadList() {
  const { threads, deleteThread } = useHayzen();
  const { setSidebarOpen } = useUi();
  const now = useNow();
  const navigate = useNavigate();
  const location = useRouterState({ select: (s) => s.location });
  const activeThread = location.pathname === "/" ? (location.search as { thread?: string }).thread : undefined;
  const [error, setError] = useState<string | null>(null);

  const remove = async (id: ThreadId) => {
    setError(null);
    try {
      await deleteThread(id);
      if (activeThread === id) void navigate({ to: "/", search: {} });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-2.5 pb-1 pt-4">
        <span className="eyebrow">Threads</span>
        {threads.length > 0 && <span className="nums text-[0.65rem] text-fg-subtle">{threads.length}</span>}
      </div>
      <ul className="-mx-1 min-h-0 flex-1 space-y-px overflow-y-auto px-1 pb-2">
        {threads.length === 0 && <li className="px-2.5 py-1.5 text-[0.75rem] text-fg-subtle">Conversations with Hayzen appear here.</li>}
        {threads.map((t) => {
          const active = t.id === activeThread;
          return (
            <li key={t.id} className="group/thread relative">
              <Link
                to="/"
                search={{ thread: t.id }}
                onClick={() => closeOnNarrow(setSidebarOpen)}
                className={cx(ROW, "h-auto py-1.5 pr-8", active && ROW_ACTIVE)}
                title={t.title}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{t.title || "Untitled thread"}</span>
                </span>
                <span className="nums flex-none text-[0.65rem] text-fg-subtle group-hover/thread:opacity-0">{relativeTime(t.updatedAt, now).replace(" ago", "")}</span>
              </Link>
              <button
                type="button"
                aria-label={`Delete thread "${t.title}"`}
                title="Delete thread"
                onClick={() => void remove(t.id)}
                className="btn btn-ghost btn-icon absolute right-1 top-1/2 size-6 -translate-y-1/2 opacity-0 transition-opacity hover:!text-bad focus:opacity-100 group-hover/thread:opacity-100"
              >
                <Trash2 size={13} />
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p className="mx-2 mb-2 rounded-md bg-bad-soft px-2 py-1 text-[0.7rem] text-bad">{error}</p>}
    </div>
  );
}

/** Bottom bar: active university, platform health, one-click Sync all, Settings. */
function UniversityBar() {
  const { semester, settings, syncAll, syncing, lastSync, syncProgress, mode, status, retry } = useHayzen();
  const { setConnectOpen, setSidebarOpen } = useUi();
  const now = useNow();
  const uni = getUniversity(settings?.universityId ?? semester?.universityId ?? "carleton");
  const connections = semester?.connections;
  const state = syncing ? "syncing" : overallState(connections);
  const last = lastSyncAt(connections);
  const progress = state === "syncing" && syncProgress && syncProgress.total > 0 ? `${syncProgress.done}/${syncProgress.total}` : null;

  let line: string;
  if (state === "syncing") line = progress ? `Syncing ${progress}` : "Syncing…";
  else if (lastSync && !lastSync.ok && now.getTime() - lastSync.at < 120_000) line = "Sync failed";
  else if (last) line = `Synced ${relativeTime(last, now)}`;
  else line = CONNECTION_WORD[state];

  return (
    <div className="space-y-2 border-t border-line p-2">
      {mode === "offline" && (
        <div className="rounded-md border border-dashed border-line-strong px-2.5 py-1.5 text-[0.7rem] leading-snug text-fg-muted">
          <span className="flex items-center gap-1.5 font-medium text-fg">
            <WifiOff size={12} /> Offline preview
          </span>
          No Hayzen server running. Demo data only; nothing is saved.
        </div>
      )}
      {mode === "live" && status.kind !== "open" && (
        <div className="rounded-md bg-warn-soft px-2.5 py-1.5 text-[0.7rem] leading-snug text-warn" role="status">
          <span className="flex items-center gap-1.5 font-medium">
            <span className="pulse-dot size-1.5 rounded-full bg-warn" />
            {status.kind === "reconnecting" || status.kind === "connecting" ? "Reconnecting…" : "Can't reach Hayzen"}
          </span>
          Showing your last loaded copy.{" "}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={retry}>
            Retry
          </button>
        </div>
      )}
      <div className="rounded-lg border border-line bg-surface p-1.5">
        <button
          type="button"
          onClick={() => setConnectOpen(true)}
          className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-hover"
          title="Manage university connection"
        >
          <span className="grid size-6 flex-none place-items-center rounded-md bg-accent-soft text-[0.62rem] font-bold text-accent-ink">
            {uni.shortName.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[0.78rem] font-medium text-fg">{uni.shortName}</span>
            <span className="nums block truncate text-[0.68rem] text-fg-subtle">{line}</span>
          </span>
          <span className="flex flex-none items-center gap-1" aria-hidden>
            {PROVIDER_ORDER.map((p) => {
              const c = connectionOf(connections, p);
              if (!c && p !== "brightspace") return null;
              return <span key={p} title={`${PROVIDER_LABEL[p].name}: ${CONNECTION_WORD[c?.state ?? "disconnected"]}`} className={cx("size-1.5 rounded-full", stateDot(c?.state))} />;
            })}
          </span>
        </button>
        <div className="mt-1 flex items-center gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-sm flex-1 justify-start"
            disabled={syncing || mode === "offline"}
            onClick={() => void syncAll().catch(() => undefined)}
            title={mode === "offline" ? "Syncing needs the Hayzen desktop app" : "Sync Brightspace, SIS and Degree Audit"}
          >
            <RefreshCw size={13} className={syncing ? "animate-spin" : ""} />
            {syncing ? "Syncing…" : "Sync all"}
          </button>
          <Link
            to="/settings"
            onClick={() => closeOnNarrow(setSidebarOpen)}
            className="btn btn-ghost btn-icon"
            activeProps={{ className: "!bg-hover !text-fg", "aria-current": "page" }}
            aria-label="Settings"
            title="Settings"
          >
            <Settings size={14} />
          </Link>
        </div>
      </div>
    </div>
  );
}

export function Sidebar() {
  const { sidebarOpen, setSidebarOpen, setPaletteOpen, requestNewChat } = useUi();
  const navigate = useNavigate();

  const newChat = () => {
    requestNewChat();
    void navigate({ to: "/", search: {} });
    closeOnNarrow(setSidebarOpen);
  };

  return (
    <>
      {sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 md:hidden" aria-hidden onClick={() => setSidebarOpen(false)} />
      )}
      <nav
        aria-label="Main"
        data-open={sidebarOpen}
        className={cx(
          "z-40 flex h-full w-[var(--sidebar-width)] flex-none flex-col border-r border-line bg-sidebar",
          "fixed inset-y-0 left-0 transition-transform duration-200 ease-[var(--ease-out-soft)] md:static md:transition-none",
          sidebarOpen ? "translate-x-0" : "-translate-x-full md:hidden",
        )}
      >
        <div className="drag-region flex h-(--titlebar-h) flex-none items-center gap-2 pl-(--titlebar-pad-left) pr-3">
          <img src="./icon.png" alt="" width={22} height={22} className="size-[22px] rounded-[6px]" />
          <span className="text-[0.9rem] font-semibold tracking-tight">Hayzen</span>
          <button type="button" className="btn btn-ghost btn-icon ml-auto" onClick={() => setSidebarOpen(false)} aria-label="Collapse sidebar" title={`Collapse sidebar (${MOD_KEY}+B)`}>
            <PanelLeftClose size={15} />
          </button>
        </div>

        <div className="flex flex-none flex-col gap-1 px-2">
          <button type="button" onClick={newChat} className={cx(ROW, "text-fg")}>
            <SquarePen size={15} /> New chat
          </button>
          <button type="button" onClick={() => setPaletteOpen(true)} className={ROW}>
            <Search size={15} /> Search
            <span className="ml-auto flex gap-0.5">
              <kbd className="kbd">{MOD_KEY}</kbd>
              <kbd className="kbd">K</kbd>
            </span>
          </button>
        </div>

        <div className="mx-3 my-2 h-px flex-none bg-line" />

        <ul className="flex flex-none flex-col gap-px px-2">
          {NAV.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                activeOptions={{ exact: item.to === "/", includeSearch: false }}
                onClick={() => closeOnNarrow(setSidebarOpen)}
                className={ROW}
                activeProps={{ className: ROW_ACTIVE, "aria-current": "page" }}
              >
                <span className="text-fg-subtle group-aria-[current=page]:text-accent-ink">{item.icon}</span>
                {item.label}
                {item.to === "/inbox" && <InboxBadge />}
              </Link>
            </li>
          ))}
        </ul>

        <div className="flex min-h-0 flex-1 flex-col px-2">
          <ThreadList />
        </div>

        <UniversityBar />
      </nav>
    </>
  );
}
