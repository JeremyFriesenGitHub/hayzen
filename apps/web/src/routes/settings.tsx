import type { AiProviderId, ChatGptAuthStatus, McpStatus, ProviderConfig, UniversityId } from "@hayzen/contracts";
import { UNIVERSITIES } from "@hayzen/core";
import { Check, Copy, Download, KeyRound, LogIn, LogOut, RotateCcw, Star, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { InlineError, PageHeader } from "~/components/bits";
import { FieldLabel, Select, Sheet, Switch } from "~/components/controls";
import { brightspaceOf, CONNECTION_WORD } from "~/components/Rail";
import { cx } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useUi } from "~/state/store";

function Group(props: { readonly title: string; readonly note?: string; readonly children: ReactNode }) {
  return (
    <section className="mb-10 grid gap-x-10 gap-y-3 lg:grid-cols-[220px_minmax(0,1fr)]">
      <div>
        <h2 className="font-title text-[1.5rem] leading-tight">{props.title}</h2>
        {props.note && <p className="mt-1 text-[0.82rem] text-pencil">{props.note}</p>}
      </div>
      <div className="min-w-0 space-y-3">{props.children}</div>
    </section>
  );
}

function Row(props: { readonly title: string; readonly detail?: ReactNode; readonly children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
      <div className="min-w-0">
        <p className="font-semibold">{props.title}</p>
        {props.detail && <div className="mt-0.5 text-[0.84rem] text-pencil">{props.detail}</div>}
      </div>
      {props.children && <div className="flex flex-wrap items-center gap-2">{props.children}</div>}
    </div>
  );
}

function KeyBadge({ p }: { readonly p: ProviderConfig }) {
  if (!p.requiresKey) return <span className="chip bg-oat text-pencil">No key needed</span>;
  return p.hasKey ? (
    <span className="chip bg-ok-soft text-ok">
      <KeyRound size={11} /> Key saved
    </span>
  ) : (
    <span className="chip bg-oat text-pencil">No key yet</span>
  );
}

// ── ChatGPT one-click sign-in ────────────────────────────────────────────────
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
    <div className="sheet relative overflow-hidden px-5 py-5">
      <span className="tape -right-4 top-3 rotate-[38deg]" aria-hidden />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-md">
          <p className="font-title text-[1.4rem] leading-tight">Use your ChatGPT plan</p>
          <p className="mt-1 text-[0.86rem] text-pencil">
            {status?.signedIn
              ? `Signed in${status.email ? ` as ${status.email}` : ""}. Ask Hayzen uses your existing subscription.`
              : "Sign in once with your ChatGPT account. No API key to copy, and nothing extra to pay for."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {status?.signedIn ? (
            <>
              {provider && !provider.isDefault && <DefaultButton id="chatgpt_oauth" onChanged={onChanged} />}
              {provider?.isDefault && <span className="chip bg-hl text-hl-ink">Default</span>}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act("ai.chatgpt.signOut")}>
                <LogOut size={14} /> Sign out
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ink" disabled={!!waiting} onClick={() => void act("ai.chatgpt.signIn")}>
              <LogIn size={16} /> {waiting ? "Waiting for browser sign-in…" : "Sign in with ChatGPT"}
            </button>
          )}
        </div>
      </div>
      <InlineError message={error} />
    </div>
  );
}

function DefaultButton({ id, onChanged }: { readonly id: AiProviderId; readonly onChanged: () => void }) {
  const { transport } = useHayzen();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-paper btn-sm"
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
      <Star size={13} /> Set default
    </button>
  );
}

const PROVIDER_BLURB: Partial<Record<AiProviderId, string>> = {
  claude_cli: "Uses your local Claude Code subscription (no API key needed).",
  agy_cli: "Uses your local Antigravity / Google subscription via `agy` (no API key needed).",
  codex_cli: "Uses your local ChatGPT / Codex CLI login (no API key needed).",
  ollama: "Free and fully local. Runs models on this computer with Ollama.",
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
    <details className="group sheet" open={p.isDefault || undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <svg aria-hidden viewBox="0 0 10 10" className="size-2.5 flex-none text-pencil transition-transform group-open:rotate-90">
          <path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="font-semibold">{p.label}</span>
        <KeyBadge p={p} />
        {p.isDefault && <span className="chip bg-hl text-hl-ink">Default</span>}
        <span className="ml-auto hidden max-w-[45%] truncate text-[0.8rem] text-pencil sm:block">{PROVIDER_BLURB[p.id]}</span>
      </summary>
      <div className="space-y-4 border-t border-rule px-5 pb-5 pt-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {p.requiresKey && (
            <FieldLabel label="API key" hint={p.hasKey ? "A key is saved. Paste a new one to replace it." : "Stored encrypted on this computer. Never shown again."}>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="field font-mono text-[0.82rem]"
                placeholder={p.hasKey ? "••••••••••••" : "Paste your key"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </FieldLabel>
          )}
          <FieldLabel label="Model">
            {modelOptions ? (
              <Select label="Model" value={model} options={modelOptions} onChange={setModel} />
            ) : (
              <input className="field font-mono text-[0.82rem]" value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />
            )}
          </FieldLabel>
          {showBaseUrl && (
            <FieldLabel label="Server URL">
              <input
                className="field font-mono text-[0.82rem]"
                value={baseUrl}
                spellCheck={false}
                placeholder={p.id === "ollama" ? "http://127.0.0.1:11434" : "https://api.openai.com/v1"}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </FieldLabel>
          )}
        </div>
        {result && (
          <p className={cx("rounded-lg px-3 py-2 text-[0.82rem]", result.ok ? "bg-ok-soft text-ok" : "bg-brick-soft text-brick")}>
            {result.ok ? "Works. " : "Didn't work. "}
            {result.message}
          </p>
        )}
        <InlineError message={error} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-ink btn-sm" disabled={!dirty || busy !== null} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          <button type="button" className="btn btn-paper btn-sm" disabled={busy !== null || (p.requiresKey && !p.hasKey)} onClick={() => void test()}>
            <Zap size={13} /> {busy === "test" ? "Testing…" : "Test connection"}
          </button>
          {!p.isDefault && (p.hasKey || !p.requiresKey) && <DefaultButton id={p.id} onChanged={onChanged} />}
          {p.requiresKey && p.hasKey && (
            <button type="button" className="btn btn-ghost btn-sm ml-auto text-pencil" disabled={busy !== null} onClick={() => void remove()}>
              <Trash2 size={13} /> Remove key
            </button>
          )}
        </div>
      </div>
    </details>
  );
}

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
    return <p className="rounded-xl border border-dashed border-rule-strong px-4 py-3 text-sm text-pencil">AI providers are set up in the Hayzen desktop app. This window is an offline preview.</p>;
  }
  const chatgpt = providers?.find((p) => p.id === "chatgpt_oauth");
  return (
    <>
      <ChatGptCard provider={chatgpt} onChanged={load} />
      <InlineError message={error} />
      {providers?.filter((p) => p.id !== "chatgpt_oauth").map((p) => <ProviderCard key={p.id} p={p} onChanged={load} />)}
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
    <div className="sheet ruled">
      <Row
        title="Let other AI apps read Hayzen"
        detail={
          status?.enabled
            ? `On · ${status.toolCount} read-only tools on this computer only${status.endpointUrl ? ` (${status.endpointUrl})` : ""}`
            : "Off. Claude Desktop and other MCP clients can't see your semester."
        }
      >
        <Switch label="Local MCP server" checked={status?.enabled ?? false} disabled={mode === "offline" || !status} onCheckedChange={(v) => void toggle(v)} />
      </Row>
      {status?.enabled && (
        <Row title="Claude Desktop" detail="Copies the config snippet, including this computer's private access token.">
          <button type="button" className="btn btn-paper btn-sm" onClick={() => void copy()}>
            {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />} {copied ? "Copied" : "Copy Claude Desktop config"}
          </button>
        </Row>
      )}
      {error && (
        <div className="px-5 pb-4">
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
      <div className="sheet ruled">
        <Row title="Export" detail="Everything Hayzen knows about your semester, as one JSON file.">
          <button type="button" className="btn btn-paper btn-sm" disabled={busy !== null || mode === "offline"} onClick={() => void exportJson()}>
            <Download size={14} /> Export JSON
          </button>
        </Row>
        <Row title="Demo semester" detail={semester?.origin === "demo" ? "The demo is loaded. It's stored separately from your own data." : "Explore Hayzen with sample courses. Your own data stays separate."}>
          <button type="button" className="btn btn-paper btn-sm" disabled={busy !== null} onClick={() => void run("demo", async () => void (await mutate("demo.load")))}>
            <RotateCcw size={14} /> {semester?.origin === "demo" ? "Reset demo" : "Load demo"}
          </button>
        </Row>
        <Row title="Wipe all data" detail="Deletes courses, history, chats and saved keys from this computer. This can't be undone.">
          <button type="button" className="btn btn-ghost btn-sm text-brick" disabled={mode === "offline"} onClick={() => { setConfirmText(""); setWipeOpen(true); }}>
            <Trash2 size={14} /> Wipe…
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
  const { settings, updateSettings, semester } = useHayzen();
  const { setConnectOpen } = useUi();
  const [error, setError] = useState<string | null>(null);
  const bs = brightspaceOf(semester?.connections);

  const patch = (p: Parameters<typeof updateSettings>[0]) => {
    setError(null);
    updateSettings(p).catch((e) => setError(errorMessage(e)));
  };

  return (
    <div className="enter">
      <PageHeader title="Settings" />

      <Group title="AI providers" note="Ask Hayzen uses whichever provider is set as default. Keys never leave this computer.">
        <AiProviders />
      </Group>

      <Group title="Preferences">
        <div className="sheet ruled">
          <Row title="Calm paper" detail="Removes the grid, tape and tilted scraps. Everything else stays the same.">
            <Switch label="Calm paper" checked={settings?.calmMode ?? false} disabled={!settings} onCheckedChange={(v) => patch({ calmMode: v })} />
          </Row>
          <Row title="University" detail="Sets letter grades and the Brightspace address.">
            <div className="w-60">
              <Select
                label="University"
                value={settings?.universityId ?? "carleton"}
                disabled={!settings}
                options={(Object.keys(UNIVERSITIES) as UniversityId[]).map((id) => ({ value: id, label: UNIVERSITIES[id].name }))}
                onChange={(v) => patch({ universityId: v })}
              />
            </div>
          </Row>
          <Row title="Brightspace" detail={CONNECTION_WORD[bs?.state ?? "disconnected"]}>
            <button type="button" className="btn btn-paper btn-sm" onClick={() => setConnectOpen(true)}>
              Manage connection
            </button>
          </Row>
        </div>
        <InlineError message={error} />
      </Group>

      <Group title="Local MCP server" note="Off by default. Only apps on this computer that you give the config to can connect.">
        <McpGroup />
      </Group>

      <Group title="Your data" note="Stored on this computer.">
        <DataGroup />
      </Group>
    </div>
  );
}
