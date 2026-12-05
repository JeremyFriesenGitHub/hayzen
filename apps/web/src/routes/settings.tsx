import type { AiProviderId, ChatGptAuthStatus, McpStatus, ProviderConfig } from "@hayzen/contracts";
import { useRouterState } from "@tanstack/react-router";
import { Check, ChevronRight, Copy, Download, KeyRound, LogIn, LogOut, Monitor, Moon, Plug, RotateCcw, Star, Sun, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { InlineError, PageHeader } from "~/components/bits";
import { CapabilityChips, useUniversities } from "~/components/ConnectSheet";
import { FieldLabel, Select, Sheet, Switch } from "~/components/controls";
import { CONNECTION_WORD, connectionOf, PROVIDER_LABEL, PROVIDER_ORDER, stateDot } from "~/lib/connections";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { themePreference, useHayzen, useNow, useUi, type ThemePreference } from "~/state/store";

const SECTIONS = [
  ["appearance", "Appearance"],
  ["university", "University"],
  ["ai", "AI providers"],
  ["mcp", "Local MCP"],
  ["data", "Data"],
] as const;

function Group(props: { readonly id: string; readonly title: string; readonly note?: string; readonly children: ReactNode }) {
  return (
    <section id={props.id} className="scroll-mt-16 border-t border-line py-7 first-of-type:border-t-0 first-of-type:pt-2">
      <div className="mb-3">
        <h2 className="text-[0.9rem] font-semibold">{props.title}</h2>
        {props.note && <p className="mt-0.5 text-[0.75rem] text-fg-muted">{props.note}</p>}
      </div>
      <div className="min-w-0 space-y-3">{props.children}</div>
    </section>
  );
}

function Row(props: { readonly title: string; readonly detail?: ReactNode; readonly children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
      <div className="min-w-0">
        <p className="text-[0.8125rem] font-medium">{props.title}</p>
        {props.detail && <div className="mt-0.5 text-[0.75rem] text-fg-muted">{props.detail}</div>}
      </div>
      {props.children && <div className="flex flex-wrap items-center gap-2">{props.children}</div>}
    </div>
  );
}

// ── Appearance ───────────────────────────────────────────────────────────────
const THEMES: ReadonlyArray<{ readonly value: ThemePreference; readonly label: string; readonly icon: ReactNode; readonly swatch: [string, string, string] }> = [
  { value: "dark", label: "Dark", icon: <Moon size={13} />, swatch: ["#0c0c0e", "#17171b", "#6b74ff"] },
  { value: "light", label: "Light", icon: <Sun size={13} />, swatch: ["#fafafa", "#ffffff", "#3d4fd6"] },
  { value: "system", label: "System", icon: <Monitor size={13} />, swatch: ["#0c0c0e", "#fafafa", "#5462eb"] },
];

function Appearance({ onError }: { readonly onError: (m: string | null) => void }) {
  const { settings, updateSettings } = useHayzen();
  const current = themePreference(settings?.theme);
  const patch = (p: Parameters<typeof updateSettings>[0]) => {
    onError(null);
    updateSettings(p).catch((e) => onError(errorMessage(e)));
  };
  return (
    <>
      <div role="radiogroup" aria-label="Theme" className="grid max-w-md grid-cols-3 gap-2">
        {THEMES.map((t) => {
          const active = current === t.value;
          return (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={!settings}
              onClick={() => patch({ theme: t.value })}
              className={cx("card overflow-hidden text-left transition-colors", active ? "!border-accent shadow-[0_0_0_1px_var(--accent)]" : "hover:border-line-strong")}
            >
              <div className="flex h-14 gap-1 p-2" style={{ background: t.value === "system" ? `linear-gradient(135deg, ${t.swatch[0]} 50%, ${t.swatch[1]} 50%)` : t.swatch[0] }}>
                <span className="w-5 rounded-sm opacity-90" style={{ background: t.swatch[1], border: "1px solid rgb(128 128 128 / 0.25)" }} />
                <span className="flex flex-1 flex-col justify-end gap-1">
                  <span className="h-1.5 w-3/4 rounded-sm" style={{ background: t.swatch[2] }} />
                  <span className="h-1.5 w-1/2 rounded-sm opacity-40" style={{ background: t.swatch[2] }} />
                </span>
              </div>
              <div className="flex items-center gap-1.5 border-t border-line px-2.5 py-1.5 text-[0.75rem] font-medium">
                {t.icon} {t.label}
                {active && <Check size={12} className="ml-auto text-accent-ink" />}
              </div>
            </button>
          );
        })}
      </div>
      <div className="card">
        <Row title="Calm mode" detail="Turns off animations and shimmer across the app.">
          <Switch label="Calm mode" checked={settings?.calmMode ?? false} disabled={!settings} onCheckedChange={(v) => patch({ calmMode: v })} />
        </Row>
      </div>
    </>
  );
}

// ── University ───────────────────────────────────────────────────────────────
function University({ onError }: { readonly onError: (m: string | null) => void }) {
  const { settings, updateSettings, semester } = useHayzen();
  const { setConnectOpen } = useUi();
  const now = useNow();
  const universities = useUniversities();
  const current = settings?.universityId ?? semester?.universityId ?? "carleton";
  const summary = universities.find((u) => u.id === current);
  return (
    <div className="card divided overflow-hidden">
      <Row title="Your university" detail="Sets letter grades, the GPA scale and which platforms Hayzen connects to.">
        <div className="w-64">
          <Select
            label="University"
            value={current}
            disabled={!settings}
            options={universities.map((u) => ({ value: u.id, label: u.name }))}
            onChange={(v) => {
              onError(null);
              updateSettings({ universityId: v }).catch((e) => onError(errorMessage(e)));
            }}
          />
        </div>
      </Row>
      <div className="px-4 py-3">
        <CapabilityChips summary={summary} />
      </div>
      {PROVIDER_ORDER.map((p) => {
        const c = connectionOf(semester?.connections, p);
        if (!c && p !== "brightspace") return null;
        return (
          <div key={p} className="flex items-center gap-3 px-4 py-2.5 text-[0.8rem]">
            <span className={cx("size-2 flex-none rounded-full", stateDot(c?.state))} />
            <span className="font-medium">{PROVIDER_LABEL[p].name}</span>
            <span className="text-fg-subtle">{CONNECTION_WORD[c?.state ?? "disconnected"]}</span>
            {c?.lastSuccessAt && <span className="nums ml-auto text-[0.7rem] text-fg-subtle">Synced {relativeTime(c.lastSuccessAt, now)}</span>}
          </div>
        );
      })}
      <div className="flex justify-end px-4 py-2.5">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConnectOpen(true)}>
          <Plug size={13} /> Manage connection
        </button>
      </div>
    </div>
  );
}

// ── AI providers ─────────────────────────────────────────────────────────────
function KeyBadge({ p }: { readonly p: ProviderConfig }) {
  if (!p.requiresKey) return <span className="chip bg-surface-2 text-fg-muted">No key needed</span>;
  return p.hasKey ? (
    <span className="chip bg-ok-soft text-ok">
      <KeyRound size={10} /> Key saved
    </span>
  ) : (
    <span className="chip bg-surface-2 text-fg-subtle">No key yet</span>
  );
}

function DefaultButton({ id, onChanged }: { readonly id: AiProviderId; readonly onChanged: () => void }) {
  const { transport } = useHayzen();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await transport.call("ai.provider.save", { id, isDefault: true, enabled: true });
          onChanged();
        } finally {
          setBusy(false);
        }
      }}
    >
      <Star size={12} /> Set default
    </button>
  );
}

function ChatGptCard({ provider, onChanged }: { readonly provider: ProviderConfig | undefined; readonly onChanged: () => void }) {
  const { transport } = useHayzen();
  const [status, setStatus] = useState<ChatGptAuthStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    transport.call("ai.chatgpt.status").then(setStatus, () => undefined);
  }, [transport]);

  const act = async (method: "ai.chatgpt.signIn" | "ai.chatgpt.signOut") => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await transport.call(method));
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const waiting = busy || status?.inProgress;
  return (
    <div className="card px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-w-md">
          <p className="flex items-center gap-2 text-[0.8125rem] font-semibold">
            ChatGPT plan
            {status?.signedIn && <span className="chip bg-ok-soft text-ok">Signed in</span>}
            {provider?.isDefault && <span className="chip bg-accent-soft text-accent-ink">Default</span>}
          </p>
          <p className="mt-0.5 text-[0.75rem] text-fg-muted">
            {status?.signedIn
              ? `Signed in${status.email ? ` as ${status.email}` : ""}. Hayzen uses your existing subscription.`
              : "Sign in once with your ChatGPT account — no API key, nothing extra to pay for."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {status?.signedIn ? (
            <>
              {provider && !provider.isDefault && <DefaultButton id="chatgpt_oauth" onChanged={onChanged} />}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act("ai.chatgpt.signOut")}>
                <LogOut size={13} /> Sign out
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" disabled={!!waiting} onClick={() => void act("ai.chatgpt.signIn")}>
              <LogIn size={13} /> {waiting ? "Waiting for browser sign-in…" : "Sign in with ChatGPT"}
            </button>
          )}
        </div>
      </div>
      <InlineError message={error} />
    </div>
  );
}

const PROVIDER_BLURB: Partial<Record<AiProviderId, string>> = {
  claude_cli: "Your local Claude Code subscription — no API key.",
  agy_cli: "Your Antigravity / Google subscription via `agy` — no API key.",
  codex_cli: "Your local ChatGPT / Codex CLI login — no API key.",
  ollama: "Free and fully local. Runs models on this computer.",
  openai_compat: "OpenAI, OpenRouter, Groq, LM Studio or any OpenAI-compatible endpoint.",
  anthropic: "Claude models with your Anthropic API key.",
  gemini: "Google Gemini with your AI Studio API key.",
};

function ProviderCard({ p, onChanged }: { readonly p: ProviderConfig; readonly onChanged: () => void }) {
  const { transport } = useHayzen();
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(p.model);
  const [baseUrl, setBaseUrl] = useState(p.baseUrl ?? "");
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const showBaseUrl = p.id === "ollama" || p.id === "openai_compat";
  const ready = p.enabled && (p.hasKey || !p.requiresKey);

  useEffect(() => {
    setModel(p.model);
    setBaseUrl(p.baseUrl ?? "");
  }, [p.model, p.baseUrl]);

  const dirty = apiKey.length > 0 || model !== p.model || (showBaseUrl && baseUrl !== (p.baseUrl ?? ""));

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      await transport.call("ai.provider.save", {
        id: p.id,
        enabled: true,
        ...(apiKey ? { apiKey } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
        ...(showBaseUrl ? { baseUrl: baseUrl.trim() } : {}),
      });
      setApiKey(""); // write-only: never kept in the renderer
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    setResult(null);
    setError(null);
    try {
      const r = await transport.call("ai.provider.test", { id: p.id });
      setResult({ ok: r.ok, message: r.message });
      if (r.models && r.models.length > 0) setModels(r.models);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    setError(null);
    try {
      await transport.call("ai.provider.remove", { id: p.id });
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const modelOptions = models ? Array.from(new Set([p.model, ...models])).filter(Boolean).map((m) => ({ value: m, label: m })) : null;

  return (
    <details className="group card overflow-hidden" open={p.isDefault || undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
        <ChevronRight size={13} className="flex-none text-fg-subtle transition-transform group-open:rotate-90" />
        <span className={cx("size-1.5 flex-none rounded-full", ready ? "bg-ok" : "border border-fg-subtle")} />
        <span className="text-[0.8125rem] font-medium">{p.label}</span>
        <KeyBadge p={p} />
        {p.isDefault && <span className="chip bg-accent-soft text-accent-ink">Default</span>}
        <span className="ml-auto hidden max-w-[45%] truncate text-[0.72rem] text-fg-subtle sm:block">{PROVIDER_BLURB[p.id]}</span>
      </summary>
      <div className="space-y-3.5 border-t border-line px-4 pb-4 pt-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          {p.requiresKey && (
            <FieldLabel label="API key" hint={p.hasKey ? "A key is saved. Paste a new one to replace it." : "Stored encrypted on this computer. Never shown again."}>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="field font-mono text-[0.75rem]"
                placeholder={p.hasKey ? "••••••••••••" : "Paste your key"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </FieldLabel>
          )}
          <FieldLabel label="Default model" hint="You can also switch models per message from the composer.">
            {modelOptions ? (
              <Select label="Model" value={model} options={modelOptions} onChange={setModel} />
            ) : (
              <input className="field font-mono text-[0.75rem]" value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />
            )}
          </FieldLabel>
          {showBaseUrl && (
            <FieldLabel label="Server URL">
              <input
                className="field font-mono text-[0.75rem]"
                value={baseUrl}
                spellCheck={false}
                placeholder={p.id === "ollama" ? "http://127.0.0.1:11434" : "https://api.openai.com/v1"}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </FieldLabel>
          )}
        </div>
        {result && (
          <p className={cx("rounded-md px-3 py-2 text-[0.75rem]", result.ok ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad")}>
            {result.ok ? "Works. " : "Didn't work. "}
            {result.message}
          </p>
        )}
        <InlineError message={error} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || busy !== null} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null || (p.requiresKey && !p.hasKey)} onClick={() => void test()}>
            <Zap size={12} /> {busy === "test" ? "Testing…" : "Test connection"}
          </button>
          {!p.isDefault && ready && <DefaultButton id={p.id} onChanged={onChanged} />}
          {p.requiresKey && p.hasKey && (
            <button type="button" className="btn btn-ghost btn-sm ml-auto" disabled={busy !== null} onClick={() => void remove()}>
              <Trash2 size={12} /> Remove key
            </button>
          )}
        </div>
      </div>
    </details>
  );
}

const PROVIDER_GROUPS: ReadonlyArray<{ readonly title: string; readonly note: string; readonly ids: readonly AiProviderId[] }> = [
  { title: "Local subscriptions", note: "Use the AI plans you already pay for, through their official CLIs on this computer.", ids: ["claude_cli", "agy_cli", "codex_cli"] },
  { title: "Local models", note: "Private and free — nothing leaves this computer.", ids: ["ollama"] },
  { title: "API keys", note: "Bring your own key. Stored encrypted with your OS keychain.", ids: ["anthropic", "gemini", "openai_compat"] },
];

function AiProviders() {
  const { transport, mode } = useHayzen();
  const [providers, setProviders] = useState<ReadonlyArray<ProviderConfig> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    transport.call("ai.providers.list").then(
      (l) => {
        setProviders(l);
        setError(null);
      },
      (e) => setError(errorMessage(e)),
    );
  }, [transport]);
  useEffect(load, [load]);

  if (mode === "offline") {
    return <p className="rounded-[10px] border border-dashed border-line-strong px-4 py-3 text-[0.8125rem] text-fg-muted">AI providers are set up in the Hayzen desktop app. This window is an offline preview.</p>;
  }
  const chatgpt = providers?.find((p) => p.id === "chatgpt_oauth");
  const grouped = new Set(PROVIDER_GROUPS.flatMap((g) => g.ids));
  const others = (providers ?? []).filter((p) => p.id !== "chatgpt_oauth" && !grouped.has(p.id));
  return (
    <>
      <ChatGptCard provider={chatgpt} onChanged={load} />
      <InlineError message={error} />
      {PROVIDER_GROUPS.map((g) => {
        const items = (providers ?? []).filter((p) => g.ids.includes(p.id));
        if (items.length === 0) return null;
        return (
          <div key={g.title} className="space-y-2 pt-2">
            <div>
              <p className="eyebrow text-[0.62rem]">{g.title}</p>
              <p className="text-[0.72rem] text-fg-subtle">{g.note}</p>
            </div>
            {items.map((p) => (
              <ProviderCard key={p.id} p={p} onChanged={load} />
            ))}
          </div>
        );
      })}
      {others.map((p) => (
        <ProviderCard key={p.id} p={p} onChanged={load} />
      ))}
    </>
  );
}

// ── Local MCP ────────────────────────────────────────────────────────────────
function McpGroup() {
  const { transport, mode } = useHayzen();
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    transport.call("mcp.status").then(setStatus, () => undefined);
  }, [transport]);

  const toggle = async (enabled: boolean) => {
    setError(null);
    try {
      setStatus(await transport.call("mcp.setEnabled", { enabled }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const copy = async () => {
    setError(null);
    try {
      const cfg = await transport.call("mcp.revealConfig");
      await navigator.clipboard.writeText(cfg.claudeDesktopConfig);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="card divided">
      <Row
        title="Let other AI apps read Hayzen"
        detail={
          status?.enabled ? (
            <span className="font-mono text-[0.7rem]">
              On · {status.toolCount} read-only tools{status.endpointUrl ? ` · ${status.endpointUrl}` : ""}
            </span>
          ) : (
            "Off. Claude Desktop and other MCP clients can't see your semester."
          )
        }
      >
        <Switch label="Local MCP server" checked={status?.enabled ?? false} disabled={mode === "offline" || !status} onCheckedChange={(v) => void toggle(v)} />
      </Row>
      {status?.enabled && (
        <Row title="Claude Desktop" detail="Copies the config snippet, including this computer's private access token.">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy()}>
            {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />} {copied ? "Copied" : "Copy config"}
          </button>
        </Row>
      )}
      {error && (
        <div className="px-4 pb-3">
          <InlineError message={error} />
        </div>
      )}
    </div>
  );
}

// ── Data ─────────────────────────────────────────────────────────────────────
function DataGroup() {
  const { transport, mutate, refresh, mode, semester } = useHayzen();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const exportJson = () =>
    run("export", async () => {
      const data = await transport.call("data.export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `hayzen-export-${data.exportedAt.slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

  return (
    <>
      <div className="card divided">
        <Row title="Export" detail="Everything Hayzen knows about your semester, as one JSON file.">
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null || mode === "offline"} onClick={() => void exportJson()}>
            <Download size={13} /> Export JSON
          </button>
        </Row>
        <Row title="Demo semester" detail={semester?.origin === "demo" ? "The demo is loaded. It's stored separately from your own data." : "Explore Hayzen with sample courses, exams and a degree audit. Your own data stays separate."}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={() => void run("demo", async () => void (await mutate("demo.load")))}>
            <RotateCcw size={13} /> {semester?.origin === "demo" ? "Reset demo" : "Load demo"}
          </button>
        </Row>
        <Row title="Wipe all data" detail="Deletes courses, history, chats and saved keys from this computer. This can't be undone.">
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={mode === "offline"}
            onClick={() => {
              setConfirmText("");
              setWipeOpen(true);
            }}
          >
            <Trash2 size={13} /> Wipe…
          </button>
        </Row>
      </div>
      <InlineError message={error} />
      <Sheet open={wipeOpen} onOpenChange={setWipeOpen} title="Wipe everything?" description="Hayzen will forget your semester, change history, chats, and every saved key and sign-in on this computer.">
        <FieldLabel label='Type "delete" to confirm'>
          <input className="field" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoFocus />
        </FieldLabel>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setWipeOpen(false)}>
            Keep my data
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={confirmText.trim().toLowerCase() !== "delete" || busy !== null}
            onClick={() =>
              void run("wipe", async () => {
                await transport.call("data.wipeAll", { confirm: "DELETE_MY_DATA" });
                setWipeOpen(false);
                await refresh();
              })
            }
          >
            {busy === "wipe" ? "Wiping…" : "Wipe all data"}
          </button>
        </div>
      </Sheet>
    </>
  );
}

export default function SettingsPage() {
  const hash = useRouterState({ select: (s) => s.location.hash });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hash) return;
    const t = setTimeout(() => document.getElementById(hash)?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <div className="enter mx-auto max-w-[820px]">
      <PageHeader title="Settings" />
      <nav aria-label="Settings sections" className="sticky top-0 z-10 -mx-1 mb-2 flex gap-1 overflow-x-auto border-b border-line bg-bg/90 px-1 py-2 backdrop-blur">
        {SECTIONS.map(([id, label]) => (
          <button
            type="button"
            key={id}
            onClick={() => document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" })}
            className={cx("whitespace-nowrap rounded-md px-2.5 py-1 text-[0.75rem] font-medium text-fg-muted transition-colors hover:bg-hover hover:text-fg", hash === id && "bg-hover text-fg")}
          >
            {label}
          </button>
        ))}
      </nav>
      <InlineError message={error} />

      <Group id="appearance" title="Appearance" note="Dark is the default. System follows your OS.">
        <Appearance onError={setError} />
      </Group>

      <Group id="university" title="University" note="One sign-in connects Brightspace, your SIS portal and the degree audit.">
        <University onError={setError} />
      </Group>

      <Group id="ai" title="AI providers" note="Pick any provider and model — switch per message from the composer. Keys never leave this computer.">
        <AiProviders />
      </Group>

      <Group id="mcp" title="Local MCP server" note="Off by default. Only apps on this computer that you give the config to can connect.">
        <McpGroup />
      </Group>

      <Group id="data" title="Your data" note="Stored on this computer.">
        <DataGroup />
      </Group>
    </div>
  );
}
