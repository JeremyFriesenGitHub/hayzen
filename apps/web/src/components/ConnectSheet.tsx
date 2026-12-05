import type { Connection, UniversityId } from "@hayzen/contracts";
import { UNIVERSITIES } from "@hayzen/core";
import { LogIn, RefreshCw, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { errorMessage } from "~/rpc/client";
import { cx, relativeTime } from "~/lib/format";
import { useHayzen, useNow, useUi } from "~/state/store";
import { InlineError } from "./bits";
import { FieldLabel, Select, Sheet } from "./controls";
import { brightspaceOf, CONNECTION_WORD } from "./Rail";

const UNI_OPTIONS = (Object.keys(UNIVERSITIES) as UniversityId[]).map((id) => ({ value: id, label: UNIVERSITIES[id].name }));

export function ConnectSheet() {
  const { connectOpen, setConnectOpen } = useUi();
  const { semester, settings, transport, refresh, syncProgress, mode } = useHayzen();
  const now = useNow();
  const [status, setStatus] = useState<Connection | null>(null);
  const [university, setUniversity] = useState<UniversityId>(settings?.universityId ?? "carleton");
  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const fromSemester = brightspaceOf(semester?.connections);
  const conn = status && fromSemester ? (Date.parse(status.lastAttemptAt ?? "0") > Date.parse(fromSemester.lastAttemptAt ?? "0") ? status : fromSemester) : (fromSemester ?? status);

  useEffect(() => {
    if (!connectOpen) return;
    setError(null);
    setLastResult(null);
    setUniversity(conn?.universityId ?? settings?.universityId ?? "carleton");
    transport.call("brightspace.status").then(setStatus, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectOpen, transport]);

  const run = async (kind: "connect" | "sync" | "disconnect") => {
    setBusy(kind);
    setError(null);
    setLastResult(null);
    try {
      if (kind === "connect") setStatus(await transport.call("brightspace.connect", { universityId: university }));
      if (kind === "disconnect") setStatus(await transport.call("brightspace.disconnect"));
      if (kind === "sync") {
        const res = await transport.call("brightspace.syncNow", { universityId: university });
        setStatus(res.connection);
        setLastResult(
          `Synced ${res.coursesSynced} course${res.coursesSynced === 1 ? "" : "s"}` +
            (res.changesProposed > 0 ? ` · ${res.changesProposed} change${res.changesProposed === 1 ? "" : "s"} waiting in Inbox` : ""),
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const state = busy === "connect" ? "waiting_for_signin" : busy === "sync" ? "syncing" : (conn?.state ?? "disconnected");
  const signedIn = state === "connected" || state === "syncing";
  const progress = syncProgress && state === "syncing" ? syncProgress : null;
  const ratio = progress && progress.total > 0 ? progress.done / progress.total : null;

  return (
    <Sheet
      open={connectOpen}
      onOpenChange={setConnectOpen}
      title="Brightspace"
      description="Hayzen signs in through your university's own Brightspace page and reads your courses on this computer."
    >
      <div className="space-y-5">
        <FieldLabel label="University">
          <Select label="University" value={university} options={UNI_OPTIONS} onChange={setUniversity} disabled={signedIn || busy !== null} />
        </FieldLabel>

        <div className="rounded-xl border border-rule bg-canvas/60 px-4 py-3" role="status" aria-live="polite">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className={cx(
                "size-2.5 flex-none rounded-full",
                state === "connected" && "bg-ok",
                state === "syncing" && "pulse-dot bg-hl-ink",
                state === "waiting_for_signin" && "pulse-dot bg-amber",
                (state === "needs_reauth" || state === "error") && "bg-brick",
                state === "disconnected" && "border-[1.5px] border-pencil",
              )}
            />
            <span className="font-semibold">{CONNECTION_WORD[state]}</span>
            {conn?.lastSuccessAt && (
              <span className="nums ml-auto text-xs text-pencil">Last sync {relativeTime(conn.lastSuccessAt, now)}</span>
            )}
          </div>
          {state === "waiting_for_signin" && (
            <p className="mt-1.5 text-[0.82rem] text-pencil">Finish signing in to {UNIVERSITIES[university].shortName} in the window that opened.</p>
          )}
          {state === "needs_reauth" && (
            <p className="mt-1.5 text-[0.82rem] text-pencil">Your Brightspace session expired. Sign in again to keep syncing; your saved data is untouched.</p>
          )}
          {conn?.error && state === "error" && <p className="mt-1.5 text-[0.82rem] text-brick">{conn.error}</p>}
          {state === "syncing" && (
            <div className="mt-3">
              <div className="h-1.5 overflow-hidden rounded-full bg-rule" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ratio === null ? undefined : Math.round(ratio * 100)}>
                {ratio === null ? (
                  <div className="h-full w-2/5 rounded-full bg-hl-ink [animation:hz-indeterminate_1.2s_ease-in-out_infinite]" />
                ) : (
                  <div className="h-full rounded-full bg-hl-ink transition-[width] duration-300" style={{ width: `${Math.max(4, ratio * 100)}%` }} />
                )}
              </div>
              {progress && <p className="nums mt-1.5 text-xs text-pencil">{progress.message}</p>}
            </div>
          )}
          {lastResult && <p className="mt-1.5 text-[0.82rem] text-ok">{lastResult}</p>}
        </div>

        <InlineError message={error} />

        <div className="flex flex-wrap gap-2">
          {!signedIn && (
            <button type="button" className="btn btn-ink" disabled={busy !== null || mode === "offline"} onClick={() => void run("connect")}>
              <LogIn size={16} /> Open Brightspace sign-in
            </button>
          )}
          {(signedIn || state === "error") && (
            <button type="button" className="btn btn-ink" disabled={busy !== null} onClick={() => void run("sync")}>
              <RefreshCw size={15} className={busy === "sync" ? "animate-spin" : ""} /> Sync now
            </button>
          )}
          {conn && conn.state !== "disconnected" && (
            <button type="button" className="btn btn-ghost text-pencil" disabled={busy !== null} onClick={() => void run("disconnect")}>
              <Unplug size={15} /> Disconnect
            </button>
          )}
        </div>
        {mode === "offline" && (
          <p className="text-xs text-pencil">Connecting needs the Hayzen desktop app. This window is an offline preview.</p>
        )}
      </div>
    </Sheet>
  );
}
