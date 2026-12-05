import type { AssessmentKind, CourseId, IsoDate } from "@hayzen/contracts";
import { getLocalParts } from "@hayzen/core";
import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "~/rpc/client";
import { makeDueAt, parseScoreInput } from "~/lib/format";
import { useHayzen, useNow, useUi } from "~/state/store";
import { InlineError } from "./bits";
import { DatePicker, FieldLabel, Select, Sheet, TimeSelect } from "./controls";

const KINDS: ReadonlyArray<{ value: AssessmentKind; label: string }> = [
  { value: "Assignment", label: "Assignment" },
  { value: "Quiz", label: "Quiz" },
  { value: "Lab", label: "Lab" },
  { value: "Project", label: "Project" },
  { value: "Exam", label: "Test or exam" },
];

export function AddDialogs() {
  const { addDialog, setAddDialog } = useUi();
  const { semester, mutate, settings } = useHayzen();
  const now = useNow();
  const tz = settings?.timezone ?? "America/Toronto";
  const today = getLocalParts(now, tz).date;
  const courses = semester?.courses ?? [];

  const [title, setTitle] = useState("");
  const [courseId, setCourseId] = useState<string>("none");
  const [kind, setKind] = useState<AssessmentKind>("Assignment");
  const [date, setDate] = useState<IsoDate | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [weight, setWeight] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!addDialog) return;
    setTitle("");
    setCourseId(addDialog === "assessment" ? (courses[0]?.id ?? "none") : "none");
    setKind("Assignment");
    setDate(null);
    setTime(addDialog === "assessment" ? "23:59" : null);
    setWeight("");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addDialog]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Give it a title.");
      return;
    }
    const due = date ? makeDueAt(date, time, tz) : undefined;
    setBusy(true);
    setError(null);
    try {
      if (addDialog === "task") {
        await mutate("task.create", {
          title: title.trim(),
          ...(courseId !== "none" ? { courseId: courseId as CourseId } : {}),
          ...(due ? { due } : {}),
        });
      } else {
        const w = parseScoreInput(weight);
        if (w === "invalid" || (w !== null && w > 100)) {
          setError("Weight must be a number between 0 and 100.");
          setBusy(false);
          return;
        }
        await mutate("assessment.create", {
          courseId: courseId as CourseId,
          title: title.trim(),
          kind,
          weight: w,
          ...(due ? { due } : {}),
        });
      }
      setAddDialog(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const courseOptions = [
    ...(addDialog === "task" ? [{ value: "none", label: "No course" }] : []),
    ...courses.map((c) => ({ value: c.id as string, label: `${c.code} · ${c.name}` })),
  ];

  return (
    <Sheet
      open={addDialog !== null}
      onOpenChange={(o) => !o && setAddDialog(null)}
      title={addDialog === "assessment" ? "New assessment" : "New task"}
    >
      <form onSubmit={submit} className="space-y-4">
        <FieldLabel label="Title">
          <input
            className="field"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={addDialog === "assessment" ? "Assignment 4: Transactions" : "Review lecture 9 notes"}
            maxLength={240}
          />
        </FieldLabel>
        {courseOptions.length > 0 && (
          <FieldLabel label="Course">
            <Select label="Course" value={courseId} options={courseOptions} onChange={setCourseId} />
          </FieldLabel>
        )}
        {addDialog === "assessment" && (
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <FieldLabel label="Kind">
              <Select label="Kind" value={kind} options={KINDS} onChange={setKind} />
            </FieldLabel>
            <FieldLabel label="Weight">
              <div className="relative">
                <input className="field nums pr-7 text-right" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="—" />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-fg-subtle">%</span>
              </div>
            </FieldLabel>
          </div>
        )}
        <div className="grid grid-cols-[1fr_9rem] gap-3">
          <FieldLabel label="Due">
            <DatePicker label="Due date" value={date} onChange={setDate} today={today} />
          </FieldLabel>
          <FieldLabel label="Time">
            <TimeSelect label="Due time" value={date ? time : null} onChange={setTime} />
          </FieldLabel>
        </div>
        <InlineError message={error} />
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn btn-ghost" onClick={() => setAddDialog(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : addDialog === "assessment" ? "Add assessment" : "Add task"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
