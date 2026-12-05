import type { Source, SourceKind } from "@hayzen/contracts";
import { resolveQuoteAnchor } from "@hayzen/core";
import { ExternalLink, MapPin, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useUi } from "~/state/store";
import { AuthorityBadge, CourseTag, InlineError } from "./bits";

const KIND_LABEL: Readonly<Record<SourceKind, string>> = {
  brightspace_announcement: "Announcement",
  brightspace_assignment: "Assignment page",
  brightspace_quiz: "Quiz page",
  brightspace_grade: "Grade entry",
  brightspace_calendar: "Calendar entry",
  brightspace_file: "Course file",
  syllabus: "Course outline",
  manual: "Added by you",
};

const WINDOW = 320;

/** Excerpt of the archived document with the exact anchored quote highlighted in place. */
function Excerpt({ source }: { readonly source: Source }) {
  const parts = useMemo(() => {
    if (source.fullText && source.anchor) {
      const hit = resolveQuoteAnchor(source.fullText, source.anchor);
      if (hit) {
        const from = Math.max(0, hit.start - WINDOW);
        const to = Math.min(source.fullText.length, hit.end + WINDOW);
        return {
          before: (from > 0 ? "… " : "") + source.fullText.slice(from, hit.start),
          quote: source.fullText.slice(hit.start, hit.end),
          after: source.fullText.slice(hit.end, to) + (to < source.fullText.length ? " …" : ""),
          anchored: true,
        };
      }
    }
    return { before: "", quote: source.quote, after: "", anchored: false };
  }, [source]);

  if (!parts.quote) return <p className="text-sm text-pencil">This source has no archived text.</p>;
  return (
    <div>
      <blockquote className="whitespace-pre-line border-l-2 border-rule-strong pl-3 text-[0.86rem] leading-relaxed text-ink-soft">
        {parts.before}
        <mark className="evidence">{parts.quote}</mark>
        {parts.after}
      </blockquote>
      {!parts.anchored && source.fullText && (
        <p className="mt-2 text-xs text-amber">The quote couldn't be located in the latest copy of this document.</p>
      )}
    </div>
  );
}

export function EvidenceMargin() {
  const { semester, transport } = useHayzen();
  const { evidenceId, closeEvidence } = useUi();
  const [fetched, setFetched] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);

  const local = evidenceId ? semester?.sources.find((s) => s.id === evidenceId) : undefined;
  const source = local ?? (fetched?.id === evidenceId ? fetched : null);

  useEffect(() => {
    setError(null);
    if (!evidenceId || local) return;
    let alive = true;
    transport.call("source.get", { id: evidenceId }).then(
      (s) => alive && setFetched(s),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [evidenceId, local, transport]);

  useEffect(() => {
    if (!evidenceId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeEvidence();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [evidenceId, closeEvidence]);

  if (!evidenceId) return null;

  const course = source?.courseId ? semester?.courses.find((c) => c.id === source.courseId) : undefined;
  const usedBy = source
    ? [
        ...(semester?.changes.filter((c) => c.sourceIds.includes(source.id) && c.status === "pending").map((c) => `Pending change · ${c.entityTitle}`) ?? []),
        ...(semester?.assessments.filter((a) => a.sourceIds.includes(source.id)).map((a) => a.title) ?? []),
      ].slice(0, 5)
    : [];

  const openOriginal = (url: string) => {
    if (window.hayzen) void window.hayzen.openExternal(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <aside
      aria-label="Evidence"
      className="enter fixed inset-y-0 right-0 z-30 w-[min(100vw,320px)] flex-none overflow-y-auto border-l border-rule bg-paper px-5 pb-8 pt-5 shadow-[var(--shadow-pop)] lg:static lg:w-[280px] lg:shadow-none"
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="margin-note">where this came from</span>
        <button type="button" onClick={closeEvidence} className="btn btn-ghost btn-sm -mr-2 px-1.5" aria-label="Close evidence">
          <X size={16} />
        </button>
      </div>

      {!source && !error && <p className="text-sm text-pencil">Opening source…</p>}
      <InlineError message={error} />

      {source && (
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <AuthorityBadge authority={source.authority} />
              <CourseTag course={course} />
            </div>
            <h2 className="font-title text-[1.35rem] leading-tight">{source.title}</h2>
            <p className="mt-1 text-xs text-pencil">
              {KIND_LABEL[source.kind]} · archived{" "}
              <span className="nums">
                {new Date(source.observedAt).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" })}
              </span>
            </p>
          </div>

          <Excerpt source={source} />

          <p className="flex items-start gap-1.5 text-xs text-pencil">
            <MapPin size={13} className="mt-px flex-none" />
            {source.location}
          </p>

          {source.url && (
            <button type="button" className="btn btn-paper btn-sm w-full" onClick={() => openOriginal(source.url!)}>
              <ExternalLink size={14} /> Open original
            </button>
          )}

          {usedBy.length > 0 && (
            <div className="border-t border-rule pt-3">
              <p className="eyebrow mb-1.5">Used for</p>
              <ul className="space-y-1 text-[0.82rem] text-ink-soft">
                {usedBy.map((u) => (
                  <li key={u} className="truncate">
                    {u}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
