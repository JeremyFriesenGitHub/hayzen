import { Menu } from "@base-ui/react/menu";
import type { Connection, ConnectionState } from "@hayzen/contracts";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Inbox,
  ListChecks,
  MessageCircleQuestion,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  WifiOff,
} from "lucide-react";
import type { ReactNode } from "react";
import { cx, relativeTime } from "~/lib/format";
import { useHayzen, useNow, useUi } from "~/state/store";

const NAV: ReadonlyArray<{ readonly to: "/" | "/calendar" | "/courses" | "/inbox" | "/ask"; readonly label: string; readonly icon: ReactNode }> = [
  { to: "/", label: "Today", icon: <Sun size={17} /> },
  { to: "/calendar", label: "Calendar", icon: <CalendarDays size={17} /> },
  { to: "/courses", label: "Courses", icon: <BookOpen size={17} /> },
  { to: "/inbox", label: "Inbox", icon: <Inbox size={17} /> },
  { to: "/ask", label: "Ask", icon: <MessageCircleQuestion size={17} /> },
];

export const CONNECTION_WORD: Readonly<Record<ConnectionState, string>> = {
  disconnected: "Not connected",
  waiting_for_signin: "Waiting for sign-in…",
  connected: "Connected",
  syncing: "Syncing…",
  needs_reauth: "Needs sign-in again",
  error: "Sync problem",
};

export function brightspaceOf(connections: ReadonlyArray<Connection> | undefined): Connection | undefined {
  return connections?.find((c) => c.provider === "brightspace");
}

const tabBase =
  "group relative flex items-center gap-2.5 rounded-l-none rounded-r-[10px] py-2 pl-4 pr-3 text-[0.92rem] font-medium text-ink-soft transition-[background-color,color,transform] duration-150 hover:bg-[rgb(117_110_98/0.08)] hover:text-ink";
const tabActive =
  "!bg-hl !text-hl-ink font-semibold translate-x-1.5 shadow-[0_1px_0_rgb(69_55_179/0.12)] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-hl-ink";

function InboxBadge() {
  const { semester } = useHayzen();
  const count = semester?.changes.filter((c) => c.status === "pending").length ?? 0;
  if (count === 0) return null;
  return (
    <span className="nums ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1.5 text-[0.7rem] font-bold text-paper" aria-label={`${count} pending`}>
      {count}
    </span>
  );
}

function AddMenu() {
  const { setAddDialog } = useUi();
  const { semester } = useHayzen();
  const hasCourses = (semester?.courses.length ?? 0) > 0;
  return (
    <Menu.Root>
      <Menu.Trigger className="btn btn-ink w-full justify-start pl-3.5">
        <Plus size={16} strokeWidth={2.5} /> Add
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={6} className="z-50 outline-none">
          <Menu.Popup className="popup w-52 p-1">
            <Menu.Item className="menu-item" onClick={() => setAddDialog("task")}>
              <ListChecks size={16} /> Task
            </Menu.Item>
            <Menu.Item className="menu-item" disabled={!hasCourses} onClick={() => setAddDialog("assessment")}>
              <ClipboardList size={16} /> Assessment
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Two separate facts: can this window reach Hayzen (transport), and how fresh is Brightspace data. */
function StatusBlock() {
  const { status, mode, semester, retry, syncProgress } = useHayzen();
  const { setConnectOpen } = useUi();
  const now = useNow();
  const bs = brightspaceOf(semester?.connections);

  return (
    <div className="space-y-1.5 px-2">
      {mode === "offline" && (
        <div className="rounded-lg border border-dashed border-rule-strong px-2.5 py-1.5 text-[0.74rem] leading-snug text-pencil">
          <span className="flex items-center gap-1.5 font-semibold text-ink-soft">
            <WifiOff size={13} /> Offline preview
          </span>
          No Hayzen server is running. Demo data only; nothing is saved.
        </div>
      )}
      {mode === "live" && status.kind !== "open" && (
        <div className="rounded-lg bg-amber-soft px-2.5 py-1.5 text-[0.74rem] leading-snug text-amber" role="status">
          <span className="flex items-center gap-1.5 font-semibold">
            <span className="pulse-dot size-1.5 rounded-full bg-amber" />
            {status.kind === "reconnecting" || status.kind === "connecting" ? "Reconnecting to Hayzen…" : "Can't reach Hayzen"}
          </span>
          {semester ? "Showing your last loaded copy." : null}{" "}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={retry}>
            Retry now
          </button>
        </div>
      )}
      {semester && (
        <button
          type="button"
          onClick={() => setConnectOpen(true)}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.76rem] text-pencil transition-colors hover:bg-[rgb(117_110_98/0.08)] hover:text-ink"
        >
          <span
            aria-hidden
            className={cx(
              "size-2 flex-none rounded-full",
              bs?.state === "connected" && "bg-ok",
              bs?.state === "syncing" && "pulse-dot bg-hl-ink",
              (bs?.state === "needs_reauth" || bs?.state === "error") && "bg-brick",
              bs?.state === "waiting_for_signin" && "pulse-dot bg-amber",
              (!bs || bs.state === "disconnected") && "border border-pencil",
            )}
          />
          <span className="min-w-0 leading-tight">
            <span className="block font-semibold text-ink-soft">Brightspace</span>
            <span className="nums block truncate">
              {bs?.state === "syncing" && syncProgress && syncProgress.total > 0
                ? `Syncing ${syncProgress.done}/${syncProgress.total}`
                : bs?.state === "connected" && bs.lastSuccessAt
                  ? `Synced ${relativeTime(bs.lastSuccessAt, now)}`
                  : CONNECTION_WORD[bs?.state ?? "disconnected"]}
            </span>
          </span>
          {bs?.state === "syncing" && <RefreshCw size={13} className="ml-auto animate-spin text-hl-ink" />}
        </button>
      )}
    </div>
  );
}

export function Rail() {
  return (
    <nav aria-label="Main" className="hidden w-[208px] flex-none flex-col border-r border-rule bg-[rgb(236_229_214/0.55)] py-5 pr-3 md:flex">
      <div className="mb-5 flex items-center gap-2.5 px-4">
        <img src="./icon.png" alt="" width={30} height={30} className="size-[30px] rounded-[8px]" />
        <span className="font-title text-[1.75rem] leading-none tracking-wide">Hayzen</span>
      </div>
      <div className="mb-4 pl-3">
        <AddMenu />
      </div>
      <ul className="flex flex-col gap-0.5">
        {NAV.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              activeOptions={{ exact: item.to === "/" }}
              className={tabBase}
              activeProps={{ className: tabActive, "aria-current": "page" }}
            >
              {item.icon}
              {item.label}
              {item.to === "/inbox" && <InboxBadge />}
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-auto space-y-3">
        <StatusBlock />
        <Link to="/settings" className={tabBase} activeProps={{ className: tabActive, "aria-current": "page" }}>
          <Settings size={17} /> Settings
        </Link>
      </div>
    </nav>
  );
}

/** Narrow widths: labeled bottom navigation (DESIGN.md responsive rule). */
export function BottomNav() {
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-paper/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {[...NAV, { to: "/settings" as const, label: "More", icon: <Settings size={17} /> }].map((item) => (
        <Link
          key={item.to}
          to={item.to}
          activeOptions={{ exact: item.to === "/" }}
          className="flex flex-1 flex-col items-center gap-0.5 rounded-lg py-2 text-[0.68rem] font-medium text-pencil"
          activeProps={{ className: "!text-hl-ink bg-hl" }}
        >
          {item.icon}
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
