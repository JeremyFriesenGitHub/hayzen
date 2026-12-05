import { HayzenRpcError } from "@hayzen/contracts/protocol";
import type {
  AppSettings,
  AppSettingsPatch,
  ChatThread,
  Connection,
  RpcInput,
  RpcOutput,
  SemesterView,
  SourceId,
  SyncProgressEvent,
  ThreadId,
} from "@hayzen/contracts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  detectEndpointResolver,
  errorMessage,
  LiveRpcClient,
  type RpcTransport,
  type TransportStatus,
  type UnaryMethodName,
} from "~/rpc/client";
import { OfflinePreviewTransport } from "~/rpc/offline";

export interface HayzenStore {
  readonly transport: RpcTransport;
  readonly mode: "live" | "offline";
  readonly status: TransportStatus;
  /** True once at least one semester snapshot has loaded (it stays visible while reconnecting). */
  readonly semester: SemesterView | null;
  readonly loadError: string | null;
  readonly settings: AppSettings | null;
  readonly syncProgress: SyncProgressEvent | null;
  readonly refresh: () => Promise<void>;
  /** Call a mutating method, then refresh the semester read model. */
  readonly mutate: <M extends UnaryMethodName>(method: M, input?: RpcInput<M>) => Promise<RpcOutput<M>>;
  readonly updateSettings: (patch: AppSettingsPatch) => Promise<void>;
  readonly retry: () => void;
  /** Recent Ask Hayzen threads, shared by the sidebar, palette and assistant. */
  readonly threads: ReadonlyArray<ChatThread>;
  readonly reloadThreads: () => void;
  readonly deleteThread: (threadId: ThreadId) => Promise<void>;
  /** One click: sync every platform of the student's university (falls back to Brightspace-only servers). */
  readonly syncAll: () => Promise<SyncSummary>;
  readonly syncing: boolean;
  readonly lastSync: SyncOutcome | null;
}

export interface SyncSummary {
  readonly coursesSynced: number;
  readonly meetingsSynced: number | null;
  readonly examsSynced: number | null;
  readonly changesProposed: number;
  readonly scope: "university" | "brightspace";
  readonly connections?: ReadonlyArray<Connection>;
}

export type SyncOutcome = { readonly ok: true; readonly summary: SyncSummary; readonly at: number } | { readonly ok: false; readonly message: string; readonly at: number };

export type ResolvedTheme = "dark" | "light";
export type ThemePreference = "dark" | "light" | "system";

/** Legacy `"paper"` is treated as light. */
export function themePreference(theme: AppSettings["theme"] | undefined): ThemePreference {
  if (theme === "paper") return "light";
  return theme ?? "dark";
}

const THEME_CACHE_KEY = "hayzen.theme";

function systemTheme(): ResolvedTheme {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Applies the theme to <html> and caches it so the next launch paints in the right colours. */
export function applyTheme(pref: ThemePreference): ResolvedTheme {
  const resolved = pref === "system" ? systemTheme() : pref;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  void window.hayzen?.setTitleBarTheme?.(resolved === "dark").catch(() => undefined);
  try {
    localStorage.setItem(THEME_CACHE_KEY, pref);
  } catch {
    // storage unavailable: theme still applies for this session
  }
  return resolved;
}

/** Called before first render: paint with the cached preference (dark by default). */
export function bootTheme(): void {
  // The desktop window is frameless: the renderer draws the title bar around the native controls.
  if (window.hayzen) {
    const mac = /Macintosh|Mac OS X/.test(navigator.userAgent);
    document.documentElement.classList.add(mac ? "desktop-mac" : "desktop-overlay");
  }
  let pref: ThemePreference = "dark";
  try {
    const cached = localStorage.getItem(THEME_CACHE_KEY);
    if (cached === "light" || cached === "dark" || cached === "system") pref = cached;
  } catch {
    // ignore
  }
  applyTheme(pref);
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // ignore
  }
}

export interface UiStore {
  readonly evidenceId: SourceId | null;
  readonly openEvidence: (id: SourceId) => void;
  readonly closeEvidence: () => void;
  readonly connectOpen: boolean;
  readonly setConnectOpen: (open: boolean) => void;
  readonly addDialog: "task" | "assessment" | null;
  readonly setAddDialog: (which: "task" | "assessment" | null) => void;
  readonly sidebarOpen: boolean;
  readonly setSidebarOpen: (open: boolean) => void;
  readonly toggleSidebar: () => void;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: (open: boolean) => void;
  /** Bumped whenever "New chat" is requested from anywhere, so the assistant can reset and focus. */
  readonly newChatNonce: number;
  readonly requestNewChat: () => void;
}

const StoreContext = createContext<HayzenStore | null>(null);
const UiContext = createContext<UiStore | null>(null);
const NowContext = createContext<Date>(new Date());

function createInitialTransport(): RpcTransport {
  const resolver = detectEndpointResolver();
  if (resolver) {
    const client = new LiveRpcClient(resolver);
    client.start();
    return client;
  }
  // No bridge and no configured URL. Only a local `vite dev` preview may fall back to demo data.
  if (import.meta.env.DEV) return new OfflinePreviewTransport();
  const client = new LiveRpcClient(() => Promise.reject(new Error("unconfigured")));
  return client;
}

export function HayzenProvider({ children }: { readonly children: ReactNode }) {
  const [transport, setTransport] = useState<RpcTransport>(createInitialTransport);
  const [status, setStatus] = useState<TransportStatus>(() =>
    transport.mode === "offline" || detectEndpointResolver() ? transport.status : { kind: "unconfigured" },
  );
  const [semester, setSemester] = useState<SemesterView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [syncProgress, setSyncProgress] = useState<SyncProgressEvent | null>(null);
  const everOpened = useRef(false);
  const semesterRef = useRef<SemesterView | null>(null);
  semesterRef.current = semester;

  // ── Status tracking (+ dev-only fallback to Offline preview if no server ever answered) ──
  useEffect(() => {
    if (transport.mode === "offline") return;
    if (!detectEndpointResolver()) {
      (transport as LiveRpcClient).stop();
      setStatus({ kind: "unconfigured" });
      return;
    }
    return transport.onStatus((s) => {
      if (s.kind === "open") everOpened.current = true;
      if (
        import.meta.env.DEV &&
        !window.hayzen &&
        !everOpened.current &&
        s.kind === "reconnecting"
      ) {
        (transport as LiveRpcClient).stop();
        setTransport(new OfflinePreviewTransport());
        return;
      }
      setStatus(s);
    });
  }, [transport]);

  // ── Semester read model: coalesced refreshes ──
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const refresh = useCallback((): Promise<void> => {
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    const run = async (): Promise<void> => {
      do {
        again.current = false;
        try {
          const next = await transport.call("semester.get");
          setSemester((prev) => (prev && prev.revision === next.revision && prev.origin === next.origin && !again.current ? prev : next));
          setLoadError(null);
        } catch (err) {
          setLoadError(errorMessage(err));
        }
      } while (again.current);
    };
    inflight.current = run().finally(() => {
      inflight.current = null;
    });
    return inflight.current;
  }, [transport]);

  const ready = transport.mode === "offline" || status.kind === "open";

  useEffect(() => {
    if (!ready) return;
    void refresh();
    transport.call("settings.get").then(setSettings, () => undefined);
  }, [ready, refresh, transport]);

  useEffect(() => {
    const offRevision = transport.subscribe("semester.subscribe", {}, (evt) => {
      const prev = semesterRef.current;
      if (!prev || evt.revision !== prev.revision || evt.origin !== prev.origin) void refresh();
    });
    const offSync = transport.subscribe("sync.progress", {}, (evt) => {
      setSyncProgress(evt);
      if (evt.phase === "done" || evt.phase === "error" || evt.phase === "needs_reauth") void refresh();
    });
    return () => {
      offRevision();
      offSync();
    };
  }, [transport, refresh]);

  // Calm mode quiets motion app-wide.
  useEffect(() => {
    document.documentElement.dataset.calm = settings?.calmMode ? "true" : "false";
  }, [settings?.calmMode]);

  // Theme: dark / light / system (legacy "paper" → light). System follows the OS live.
  const pref = settings ? themePreference(settings.theme) : null;
  useEffect(() => {
    if (!pref) return;
    applyTheme(pref);
    if (pref !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [pref]);

  // ── Threads ──
  const [threads, setThreads] = useState<ReadonlyArray<ChatThread>>([]);
  const reloadThreads = useCallback(() => {
    transport.call("chat.threads.list").then(
      (list) => setThreads([...list].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))),
      () => undefined,
    );
  }, [transport]);
  useEffect(() => {
    if (ready) reloadThreads();
  }, [ready, reloadThreads]);
  const deleteThread = useCallback(
    async (threadId: ThreadId) => {
      const prev = threads;
      setThreads((t) => t.filter((x) => x.id !== threadId));
      try {
        await transport.call("chat.thread.delete", { threadId });
      } catch (err) {
        setThreads(prev);
        throw err;
      } finally {
        reloadThreads();
      }
    },
    [transport, threads, reloadThreads],
  );

  // ── Sync all ──
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<SyncOutcome | null>(null);
  const syncAll = useCallback(async (): Promise<SyncSummary> => {
    setSyncing(true);
    setSyncProgress(null);
    try {
      let summary: SyncSummary;
      try {
        const res = await transport.call("university.syncAll", {});
        summary = {
          coursesSynced: res.coursesSynced,
          meetingsSynced: res.meetingsSynced,
          examsSynced: res.examsSynced,
          changesProposed: res.changesProposed,
          scope: "university",
          connections: res.connections,
        };
      } catch (err) {
        // Older servers don't know `university.syncAll` yet: fall back to Brightspace-only sync.
        const unknownMethod =
          err instanceof HayzenRpcError &&
          (err.code === "NotFound" || err.code === "Invalid") &&
          /method|university\.syncAll|unknown/i.test(err.message);
        if (!unknownMethod) throw err;
        const res = await transport.call("brightspace.syncNow", {});
        summary = {
          coursesSynced: res.coursesSynced,
          meetingsSynced: null,
          examsSynced: null,
          changesProposed: res.changesProposed,
          scope: "brightspace",
          connections: [res.connection],
        };
      }
      const failed = (summary.connections ?? []).filter((c) => c.state === "error" || c.state === "needs_reauth");
      const succeeded = (summary.connections ?? []).some((c) => c.state === "connected");
      if (failed.length > 0 && !succeeded) {
        setLastSync({
          ok: false,
          message: failed[0]?.error ?? "Sign in again to finish syncing.",
          at: Date.now(),
        });
      } else {
        setLastSync({ ok: true, summary, at: Date.now() });
      }
      return summary;
    } catch (err) {
      setLastSync({ ok: false, message: errorMessage(err), at: Date.now() });
      throw err;
    } finally {
      setSyncing(false);
      setSyncProgress(null);
      void refresh();
    }
  }, [transport, refresh]);

  const mutate = useCallback(
    async <M extends UnaryMethodName>(method: M, input?: RpcInput<M>): Promise<RpcOutput<M>> => {
      const out = await transport.call(method, input);
      void refresh();
      return out;
    },
    [transport, refresh],
  );

  const updateSettings = useCallback(
    async (patch: AppSettingsPatch) => {
      setSettings((prev) => {
        if (!prev) return prev;
        const next: AppSettings = { ...prev };
        for (const [k, v] of Object.entries(patch)) if (v !== undefined) (next as Record<string, unknown>)[k] = v;
        return next;
      });
      try {
        setSettings(await transport.call("settings.update", patch));
      } catch (err) {
        transport.call("settings.get").then(setSettings, () => undefined);
        throw err;
      }
    },
    [transport],
  );

  const retry = useCallback(() => {
    if (transport instanceof LiveRpcClient) transport.retryNow();
    else void refresh();
  }, [transport, refresh]);

  const value = useMemo<HayzenStore>(
    () => ({
      transport,
      mode: transport.mode,
      status,
      semester,
      loadError,
      settings,
      syncProgress,
      refresh,
      mutate,
      updateSettings,
      retry,
      threads,
      reloadThreads,
      deleteThread,
      syncAll,
      syncing,
      lastSync,
    }),
    [
      transport,
      status,
      semester,
      loadError,
      settings,
      syncProgress,
      refresh,
      mutate,
      updateSettings,
      retry,
      threads,
      reloadThreads,
      deleteThread,
      syncAll,
      syncing,
      lastSync,
    ],
  );

  // ── UI-only state ──
  const [evidenceId, setEvidenceId] = useState<SourceId | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [addDialog, setAddDialog] = useState<"task" | "assessment" | null>(null);
  const [sidebarOpen, setSidebarOpenState] = useState(() =>
    readFlag("hayzen.sidebar", typeof window === "undefined" || window.innerWidth >= 900),
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newChatNonce, setNewChatNonce] = useState(0);
  const setSidebarOpen = useCallback((open: boolean) => {
    setSidebarOpenState(open);
    writeFlag("hayzen.sidebar", open);
  }, []);
  const toggleSidebar = useCallback(() => {
    setSidebarOpenState((o) => {
      writeFlag("hayzen.sidebar", !o);
      return !o;
    });
  }, []);
  const requestNewChat = useCallback(() => setNewChatNonce((n) => n + 1), []);
  const ui = useMemo<UiStore>(
    () => ({
      evidenceId,
      openEvidence: setEvidenceId,
      closeEvidence: () => setEvidenceId(null),
      connectOpen,
      setConnectOpen,
      addDialog,
      setAddDialog,
      sidebarOpen,
      setSidebarOpen,
      toggleSidebar,
      paletteOpen,
      setPaletteOpen,
      newChatNonce,
      requestNewChat,
    }),
    [evidenceId, connectOpen, addDialog, sidebarOpen, setSidebarOpen, toggleSidebar, paletteOpen, newChatNonce, requestNewChat],
  );

  // ── Clock: one tick per 30s keeps "in progress" / "due today" honest. ──
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") setNow(new Date());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <StoreContext.Provider value={value}>
      <UiContext.Provider value={ui}>
        <NowContext.Provider value={now}>{children}</NowContext.Provider>
      </UiContext.Provider>
    </StoreContext.Provider>
  );
}

export function useHayzen(): HayzenStore {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useHayzen must be used inside <HayzenProvider>");
  return ctx;
}

export function useUi(): UiStore {
  const ctx = useContext(UiContext);
  if (!ctx) throw new Error("useUi must be used inside <HayzenProvider>");
  return ctx;
}

export function useNow(): Date {
  return useContext(NowContext);
}

/** The loaded semester. Screens only render once it exists, so this never returns null there. */
export function useSemester(): SemesterView {
  const { semester } = useHayzen();
  if (!semester) throw new Error("Semester not loaded yet");
  return semester;
}
