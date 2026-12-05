import type { Connection, UniversityId, UniversityManifestSummary } from "@hayzen/contracts";
import { getUniversity, listUniversitySummaries } from "@hayzen/core";
import { Check, GitPullRequest, KeyRound, LogIn, Minus, RefreshCw, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { CONNECTION_WORD, connectionOf, PROVIDER_LABEL, PROVIDER_ORDER, stateDot } from "~/lib/connections";
import { cx, relativeTime } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useUi } from "~/state/store";
import { InlineError, Progress } from "./bits";
import { FieldLabel, Select, Sheet } from "./controls";

/** University manifests from the server, falling back to the bundled list on older servers. */
export function useUniversities(): ReadonlyArray<UniversityManifestSummary> {
  const { transport } = useHayzen();
  const [list, setList] = useState<ReadonlyArray<UniversityManifestSummary>>(() => listUniversitySummaries());
  useEffect(() => {
    let alive = true;
    transport.call("university.list").then(
      (l) => alive && l.length > 0 && setList(l),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [transport]);
  return list;
}

const CAPABILITIES: ReadonlyArray<{ readonly key: keyof UniversityManifestSummary["capabilities"]; readonly label: string }> = [
  { key: "singleSso", label: "Single sign-on" },
  { key: "lms", label: "Brightspace LMS" },
  { key: "timetable", label: "SIS timetable" },
  { key: "exams", label: "Official exams" },
  { key: "officialGrades", label: "Official grades" },
  { key: "degreeAudit", label: "Degree audit" },
];

export function CapabilityChips({ summary }: { readonly summary: UniversityManifestSummary | undefined }) {
  if (!summary) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {CAPABILITIES.map(({ key, label }) => {
        const on = summary.capabilities[key];
        return (
          <li key={key} className={cx("chip", on ? "bg-ok-soft text-ok" : "bg-surface-2 text-fg-subtle")}>
            {on ? <Check size={11} /> : <Minus size={11} />}
            {label}
          </li>
        );
      })}
    </ul>
  );
}

function PlatformRow({ conn, provider, supported }: { readonly conn: Connection | undefined; readonly provider: (typeof PROVIDER_ORDER)[number]; readonly supported: boolean }) {
  const now = useNow();
  const meta = PROVIDER_LABEL[provider];
  const state = conn?.state ?? "disconnected";
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <span aria-hidden className={cx("size-2 flex-none rounded-full", supported ? stateDot(state) : "bg-surface-3")} />
      <div className="min-w-0 flex-1">
        <p className="text-[0.8125rem] font-medium">{meta.name}</p>
        <p className="truncate text-[0.72rem] text-fg-subtle">{supported ? meta.what : "Not available for this university yet"}</p>
        {conn?.error && (state === "error" || state === "needs_reauth") && <p className="mt-0.5 text-[0.72rem] text-bad">{conn.error}</p>}
      </div>
      {supported && (
        <div className="flex-none text-right">
          <p className={cx("text-[0.72rem] font-medium", state === "connected" ? "text-ok" : state === "error" || state === "needs_reauth" ? "text-bad" : "text-fg-muted")}>{CONNECTION_WORD[state]}</p>
          {conn?.lastSuccessAt && <p className="nums text-[0.68rem] text-fg-subtle">{relativeTime(conn.lastSuccessAt, now)}</p>}
        </div>
      )}
    </li>
  );
}

export function ConnectSheet() {
  const { connectOpen, setConnectOpen } = useUi();
  const { semester, settings, transport, refresh, syncProgress, mode, syncAll, syncing, updateSettings } = useHayzen();
  const universities = useUniversities();
  const [university, setUniversity] = useState<UniversityId>(settings?.universityId ?? "carleton");
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [freshBs, setFreshBs] = useState<Connection | null>(null);

  useEffect(() => {
    if (!connectOpen) return;
    setError(null);
    setResult(null);
    setUniversity(settings?.universityId ?? semester?.universityId ?? "carleton");
    transport.call("brightspace.status").then(setFreshBs, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectOpen, transport]);

  const summary = universities.find((u) => u.id === university);
  const profile = getUniversity(university);
  const connections = semester?.connections ?? [];
  const bsFromSemester = connectionOf(connections, "brightspace");
  const bs =
    freshBs && bsFromSemester
      ? Date.parse(freshBs.lastAttemptAt ?? "0") > Date.parse(bsFromSemester.lastAttemptAt ?? "0")
        ? freshBs
        : bsFromSemester
      : (bsFromSemester ?? freshBs ?? undefined);
  const anyConnected = connections.some((c) => c.state === "connected" || c.state === "syncing") || bs?.state === "connected";
  const progress = syncing && syncProgress ? syncProgress : null;
  const ratio = progress && progress.total > 0 ? progress.done / progress.total : null;

  const connect = async () => {
    setBusy("connect");
    setError(null);
    setResult(null);
    try {
      if (settings && settings.universityId !== university) await updateSettings({ universityId: university });
      setFreshBs(await transport.call("brightspace.connect", { universityId: university }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const disconnect = async () => {
    setBusy("disconnect");
    setError(null);
    try {
      setFreshBs(await transport.call("brightspace.disconnect"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const sync = async () => {
    setError(null);
    setResult(null);
    try {
      const s = await syncAll();
      const parts = [`${s.coursesSynced} course${s.coursesSynced === 1 ? "" : "s"}`];
      if (s.meetingsSynced !== null) parts.push(`${s.meetingsSynced} class meetings`);
      if (s.examsSynced !== null) parts.push(`${s.examsSynced} exams`);
      setResult(`Synced ${parts.join(" · ")}${s.changesProposed > 0 ? ` — ${s.changesProposed} change${s.changesProposed === 1 ? "" : "s"} waiting in Inbox` : ""}${s.scope === "brightspace" ? " (Brightspace only on this server)" : ""}.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const waiting = busy === "connect";
  const supported = {
    brightspace: summary?.capabilities.lms ?? true,
    banner_sis: summary?.capabilities.timetable ?? false,
    uachieve_audit: summary?.capabilities.degreeAudit ?? false,
  } as const;

  return (
    <Sheet
      open={connectOpen}
      onOpenChange={setConnectOpen}
      width="max-w-[560px]"
      title="Connect your university"
      description="Sign in once through your university's own login page. Hayzen reads your courses, timetable, exams and audit on this computer — nothing is sent anywhere else."
    >
      <div className="space-y-4">
        <FieldLabel label="University">
          <Select
            label="University"
            value={university}
            options={universities.map((u) => ({ value: u.id, label: u.name }))}
            onChange={setUniversity}
            disabled={anyConnected || busy !== null}
          />
        </FieldLabel>

        <CapabilityChips summary={summary} />

        {summary?.capabilities.singleSso && (
          <div className="flex gap-2.5 rounded-lg border border-accent/25 bg-accent-soft px-3 py-2.5 text-[0.78rem] text-fg-muted">
            <KeyRound size={14} className="mt-0.5 flex-none text-accent-ink" />
            <p>
              <span className="font-medium text-fg">One sign-in, every platform.</span> {profile.shortName}'s SSO session unlocks Brightspace, the {summary.portalName} SIS and the degree audit together. Hayzen keeps the session in an isolated, encrypted browser profile and never sees your password.
            </p>
          </div>
        )}

        <ul className="card divided" role="status" aria-live="polite">
          {PROVIDER_ORDER.map((p) => (
            <PlatformRow key={p} provider={p} conn={p === "brightspace" ? bs : connectionOf(connections, p)} supported={supported[p]} />
          ))}
        </ul>

        {syncing && (
          <div>
            {ratio === null ? (
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                <div className="h-full w-2/5 rounded-full bg-accent [animation:hz-indeterminate_1.2s_ease-in-out_infinite]" />
              </div>
            ) : (
              <Progress value={ratio} />
            )}
            {progress && <p className="nums mt-1.5 text-[0.72rem] text-fg-subtle">{progress.message}</p>}
          </div>
        )}
        {waiting && <p className="text-[0.78rem] text-fg-muted">Finish signing in to {profile.shortName} in the window that opened.</p>}
        {result && <p className="rounded-md bg-ok-soft px-3 py-2 text-[0.78rem] text-ok">{result}</p>}
        <InlineError message={error} />

        <div className="flex flex-wrap gap-2">
          {!anyConnected && (
            <button type="button" className="btn btn-primary" disabled={busy !== null || syncing || mode === "offline"} onClick={() => void connect()}>
              <LogIn size={14} /> {waiting ? "Waiting for sign-in…" : `Sign in with ${profile.shortName}`}
            </button>
          )}
          {(anyConnected || bs?.state === "error" || bs?.state === "needs_reauth") && (
            <button type="button" className="btn btn-primary" disabled={busy !== null || syncing || mode === "offline"} onClick={() => void sync()}>
              <RefreshCw size={14} className={syncing ? "animate-spin" : ""} /> {syncing ? "Syncing…" : "Sync all"}
            </button>
          )}
          {bs?.state === "needs_reauth" && (
            <button type="button" className="btn btn-secondary" disabled={busy !== null || mode === "offline"} onClick={() => void connect()}>
              <LogIn size={14} /> Sign in again
            </button>
          )}
          {bs && bs.state !== "disconnected" && (
            <button type="button" className="btn btn-ghost ml-auto" disabled={busy !== null || syncing} onClick={() => void disconnect()}>
              <Unplug size={14} /> Disconnect
            </button>
          )}
        </div>
        {mode === "offline" && <p className="text-[0.72rem] text-fg-subtle">Connecting needs the Hayzen desktop app. This window is an offline preview.</p>}

        <div className="flex gap-2.5 border-t border-line pt-3.5 text-[0.75rem] text-fg-subtle">
          <GitPullRequest size={14} className="mt-0.5 flex-none" />
          <p>
            <span className="font-medium text-fg-muted">Don't see your university?</span> Hayzen is open source. Each school is a small manifest (Brightspace origin, SIS SSO entry, audit URLs) in{" "}
            <code className="rounded bg-surface-2 px-1 font-mono text-[0.7rem]">packages/core/src/universities.ts</code>. Add yours and open a pull request — every student at your school benefits.
          </p>
        </div>
      </div>
    </Sheet>
  );
}
