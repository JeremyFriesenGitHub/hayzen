import { FlaskConical } from "lucide-react";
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
    <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-accent-soft px-4 py-1.5 text-[0.75rem]">
      <span className="flex items-center gap-1.5 font-semibold text-accent-ink">
        <FlaskConical size={13} /> Demo semester
      </span>
      <span className="text-fg-muted">Sample data, stored separately from your own.</span>
      {error && <span className="text-bad">{error}</span>}
      <span className="ml-auto flex gap-1.5">
        <button type="button" className="btn btn-primary btn-sm h-6" onClick={() => setConnectOpen(true)}>
          Connect your university
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm h-6"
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
  );
}
