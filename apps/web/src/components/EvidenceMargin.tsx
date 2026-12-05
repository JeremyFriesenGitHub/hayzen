import type { Source, SourceKind } from "@hayzen/contracts";
import { resolveQuoteAnchor } from "@hayzen/core";
import { AlertCircle, ExternalLink, FileSearch, MapPin, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useUi } from "~/state/store";
import { AuthorityBadge, CourseTag } from "./bits";

const KIND_LABEL: Readonly<Record<SourceKind, string>> = {
  brightspace_announcement: "Announcement",
  brightspace_assignment: "Assignment page",
  brightspace_quiz: "Quiz page",
  brightspace_grade: "Grade entry",
  brightspace_calendar: "Calendar entry",
  brightspace_file: "Course file",
  banner_schedule: "SIS timetable",
  banner_exam: "Official exam schedule",
  banner_grades: "Official final grades",
  banner_status: "Registration status",
  banner_holds: "Account holds",
  uachieve_audit: "Degree audit",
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

  if (!parts.quote) return <p className="text-sm text-muted-foreground">This source has no archived text.</p>;
  return (
    <div>
      <blockquote className="whitespace-pre-line rounded-lg border border-border/70 bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        {parts.before}
        <mark className="evidence">{parts.quote}</mark>
        {parts.after}
      </blockquote>
      {!parts.anchored && source.fullText && (
        <p className="mt-2 text-xs text-warning-foreground">
          The quote couldn&apos;t be located in the latest copy of this document.
        </p>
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
        ...(semester?.changes
          .filter((c) => c.sourceIds.includes(source.id) && c.status === "pending")
          .map((c) => `Pending change · ${c.entityTitle}`) ?? []),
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
      className="enter fixed inset-y-0 right-0 z-40 flex w-[min(100vw,340px)] flex-none flex-col border-l border-border bg-card text-card-foreground shadow-lg/20 lg:static lg:z-auto lg:w-[320px] lg:shadow-none"
    >
      <div className="flex h-11 flex-none items-center gap-2 border-b border-border/70 px-4">
        <FileSearch className="size-3.5 text-muted-foreground" />
        <span className="text-sm font-medium">Evidence</span>
        <span className="text-xs text-muted-foreground">where this came from</span>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={closeEvidence}
          className="ml-auto -mr-1.5"
          aria-label="Close evidence"
        >
          <X />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4">
        {!source && !error && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3.5" /> Opening source…
          </div>
        )}
        {error && (
          <Alert variant="error">
            <AlertCircle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {source && (
          <div className="space-y-4">
            <div>
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <AuthorityBadge authority={source.authority} />
                <CourseTag course={course} />
              </div>
              <h2 className="text-sm font-semibold leading-snug text-foreground">{source.title}</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {KIND_LABEL[source.kind]} · archived{" "}
                <span className="tabular-nums">
                  {new Date(source.observedAt).toLocaleDateString("en-CA", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
              </p>
            </div>

            <Excerpt source={source} />

            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <MapPin className="mt-0.5 size-3.5 flex-none" />
              {source.location}
            </p>

            {source.url && (
              <Button size="sm" variant="outline" className="w-full" onClick={() => openOriginal(source.url!)}>
                <ExternalLink /> Open original
              </Button>
            )}

            {usedBy.length > 0 && (
              <div className="border-t border-border/70 pt-3">
                <p className="mb-1.5 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Used for
                </p>
                <ul className="space-y-1 text-xs text-muted-foreground">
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
      </div>
    </aside>
  );
}
