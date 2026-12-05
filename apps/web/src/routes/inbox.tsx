import type { Change } from "@hayzen/contracts";
import { useSearch } from "@tanstack/react-router";
import { History as HistoryIcon, Inbox as InboxIcon, Undo2 } from "lucide-react";
import { CourseTag, EmptyNote, InlineError, PageHeader, Section } from "~/components/bits";
import { ChangeCard, FIELD_LABEL, STATUS_BADGE, useChangeAction } from "~/components/ChangeCard";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { relativeTime } from "~/lib/format";
import { useNow, useSemester } from "~/state/store";

function History({ changes }: { readonly changes: ReadonlyArray<Change> }) {
  const semester = useSemester();
  const now = useNow();
  const { run, busy, error } = useChangeAction();
  if (changes.length === 0) return null;
  return (
    <Section title="History" icon={<HistoryIcon className="size-3.5" />} aside={<span className="nums">{changes.length}</span>}>
      <ul className="card divided overflow-hidden">
        {changes.map((c) => {
          const course = c.courseId ? semester.courses.find((x) => x.id === c.courseId) : undefined;
          const s = STATUS_BADGE[c.status];
          return (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-[0.78rem]">
              <Badge variant={s.variant} size="sm" className="w-[4.8rem] justify-center">
                {s.word}
              </Badge>
              <CourseTag course={course} />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{c.entityTitle}</span>
                <span className="nums font-mono text-[0.7rem] text-muted-foreground">
                  {" "}
                  · {FIELD_LABEL[c.field].toLowerCase()} {c.oldDisplay ? `${c.oldDisplay} → ` : ""}
                  {c.newDisplay}
                </span>
              </span>
              <span className="nums text-[0.68rem] text-muted-foreground">{relativeTime(c.resolvedAt ?? c.createdAt, now)}</span>
              {(c.status === "approved" || c.status === "dismissed") && (
                <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => void run(c.id, "change.undo")}>
                  <Undo2 /> Undo
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <InlineError message={error} />
    </Section>
  );
}

export default function InboxPage() {
  const semester = useSemester();
  const { change: focus } = useSearch({ from: "/inbox" });
  const pending = semester.changes
    .filter((c) => c.status === "pending")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const resolved = semester.changes
    .filter((c) => c.status !== "pending")
    .sort((a, b) => Date.parse(b.resolvedAt ?? b.createdAt) - Date.parse(a.resolvedAt ?? a.createdAt))
    .slice(0, 40);

  return (
    <div className="enter mx-auto max-w-[760px]">
      <PageHeader
        title="Inbox"
        note={
          pending.length > 0
            ? `${pending.length} change${pending.length === 1 ? "" : "s"} waiting. Nothing in your semester changes until you approve it.`
            : "Every change from sync or Hayzen lands here first."
        }
      />
      <Section title="Needs review" icon={<InboxIcon className="size-3.5" />}>
        {pending.length === 0 ? (
          <EmptyNote>
            No changes to review. When a sync or Hayzen finds something different, it appears here as a diff for you to approve.
          </EmptyNote>
        ) : (
          <ul className="space-y-3">
            {pending.map((c) => (
              <li key={c.id}>
                <ChangeCard change={c} focused={c.id === focus} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <History changes={resolved} />
    </div>
  );
}
