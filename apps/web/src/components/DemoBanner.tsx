import { useState } from "react";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useUi } from "~/state/store";

/** Persistent while the semester is the isolated demo — demo data is never mistaken for real data. */
export function DemoBanner() {
  const { semester, mutate } = useHayzen();
  const { setConnectOpen } = useUi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (semester?.origin !== "demo") return null;

  return (
    <div className="relative border-b border-rule bg-[rgb(221_213_255/0.38)] px-6 py-2.5 md:px-10">
      <div className="mx-auto flex max-w-[1080px] flex-wrap items-center gap-x-4 gap-y-2 text-[0.86rem]">
        <span className="margin-note -my-1 text-[1.3rem] text-hl-ink">demo semester</span>
        <span className="text-ink-soft">These courses are sample data, kept apart from your own.</span>
        {error && <span className="text-brick">{error}</span>}
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn btn-ink btn-sm" onClick={() => setConnectOpen(true)}>
            Connect Brightspace
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await mutate("demo.clear");
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Clear demo
          </button>
        </span>
      </div>
    </div>
  );
}
