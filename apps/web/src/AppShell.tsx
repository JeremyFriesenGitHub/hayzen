import { Outlet } from "@tanstack/react-router";
import { AlertTriangle, Loader2 } from "lucide-react";
import { AddDialogs } from "./components/AddDialogs";
import { ConnectSheet } from "./components/ConnectSheet";
import { DemoBanner } from "./components/DemoBanner";
import { EvidenceMargin } from "./components/EvidenceMargin";
import { BottomNav, Rail } from "./components/Rail";
import { useHayzen } from "./state/store";

/** Full-page state before the first semester snapshot arrives. Honest about why. */
function Boot() {
  const { status, loadError, retry } = useHayzen();
  let title = "Opening your notebook…";
  let body: string | null = null;
  let problem = false;
  if (status.kind === "incompatible") {
    title = "Hayzen needs a restart";
    body = `This window and the local server speak different protocol versions (server v${status.serverProtocol}). Quit and reopen Hayzen.`;
    problem = true;
  } else if (status.kind === "unauthorized") {
    title = "This window isn't authorized";
    body = status.message;
    problem = true;
  } else if (status.kind === "unconfigured") {
    title = "No Hayzen server to talk to";
    body = "Open Hayzen from the desktop app, or set VITE_HAYZEN_WS_URL and VITE_HAYZEN_TOKEN for a standalone web build.";
    problem = true;
  } else if (status.kind === "reconnecting") {
    title = "Waiting for the local Hayzen server…";
    body = "It usually starts within a few seconds.";
  } else if (loadError) {
    title = "Couldn't load your semester";
    body = loadError;
    problem = true;
  }
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="sheet max-w-md px-8 py-7 text-center">
        <img src="./icon.png" alt="" width={44} height={44} className="mx-auto mb-3 size-11 rounded-xl" />
        <h1 className="font-title text-[1.8rem] leading-tight">{title}</h1>
        {body && <p className="mt-2 text-sm text-pencil">{body}</p>}
        <div className="mt-5 flex justify-center">
          {problem ? (
            <button type="button" className="btn btn-paper" onClick={retry}>
              <AlertTriangle size={15} /> Try again
            </button>
          ) : (
            <Loader2 className="animate-spin text-pencil" size={20} aria-label="Loading" />
          )}
        </div>
      </div>
    </div>
  );
}

export function AppShell() {
  const { semester } = useHayzen();
  if (!semester) return <Boot />;
  return (
    <div className="flex h-full">
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1080px] px-6 pb-28 pt-9 md:px-10 md:pb-16">
            <Outlet />
          </div>
        </main>
      </div>
      <EvidenceMargin />
      <BottomNav />
      <ConnectSheet />
      <AddDialogs />
    </div>
  );
}
