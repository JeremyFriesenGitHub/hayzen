import type {
  AppSettings,
  AppSettingsPatch,
  RpcInput,
  RpcOutput,
  SemesterView,
  SourceId,
  SyncProgressEvent,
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
}

export interface UiStore {
  readonly evidenceId: SourceId | null;
  readonly openEvidence: (id: SourceId) => void;
  readonly closeEvidence: () => void;
  readonly connectOpen: boolean;
  readonly setConnectOpen: (open: boolean) => void;
  readonly addDialog: "task" | "assessment" | null;
  readonly setAddDialog: (which: "task" | "assessment" | null) => void;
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

  // Calm mode is a document-level attribute so CSS can drop grid, tape and tilt.
  useEffect(() => {
    document.documentElement.dataset.calm = settings?.calmMode ? "true" : "false";
  }, [settings?.calmMode]);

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
    }),
    [transport, status, semester, loadError, settings, syncProgress, refresh, mutate, updateSettings, retry],
  );

  // ── UI-only state ──
  const [evidenceId, setEvidenceId] = useState<SourceId | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [addDialog, setAddDialog] = useState<"task" | "assessment" | null>(null);
  const ui = useMemo<UiStore>(
    () => ({
      evidenceId,
      openEvidence: setEvidenceId,
      closeEvidence: () => setEvidenceId(null),
      connectOpen,
      setConnectOpen,
      addDialog,
      setAddDialog,
    }),
    [evidenceId, connectOpen, addDialog],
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
