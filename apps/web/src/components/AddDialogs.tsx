import type { AssessmentKind, CourseId, IsoDate } from "@hayzen/contracts";
import { getLocalParts } from "@hayzen/core";
import { AlertCircle } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { makeDueAt, parseScoreInput } from "~/lib/format";
import { errorMessage } from "~/rpc/client";
import { useHayzen, useNow, useUi } from "~/state/store";
import { DatePicker, TimeSelect } from "./controls";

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
  const selectedCourseLabel = courseOptions.find((o) => o.value === courseId)?.label ?? "Select course";
  const selectedKindLabel = KINDS.find((k) => k.value === kind)?.label ?? kind;

  return (
    <Dialog open={addDialog !== null} onOpenChange={(o) => !o && setAddDialog(null)}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{addDialog === "assessment" ? "New assessment" : "New task"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <DialogPanel className="space-y-4">
            <label className="block space-y-1">
              <span className="block text-xs font-medium text-foreground">Title</span>
              <Input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={addDialog === "assessment" ? "Assignment 4: Transactions" : "Review lecture 9 notes"}
                maxLength={240}
              />
            </label>

            {courseOptions.length > 0 && (
              <div className="space-y-1">
                <span className="block text-xs font-medium text-foreground">Course</span>
                <Select value={courseId} onValueChange={(v) => v && setCourseId(v)}>
                  <SelectTrigger aria-label="Course">
                    <SelectValue>{selectedCourseLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {courseOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}

            {addDialog === "assessment" && (
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <div className="space-y-1">
                  <span className="block text-xs font-medium text-foreground">Kind</span>
                  <Select value={kind} onValueChange={(v) => v && setKind(v as AssessmentKind)}>
                    <SelectTrigger aria-label="Kind">
                      <SelectValue>{selectedKindLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {KINDS.map((k) => (
                        <SelectItem key={k.value} value={k.value}>
                          {k.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                <label className="block space-y-1">
                  <span className="block text-xs font-medium text-foreground">Weight</span>
                  <div className="relative">
                    <Input
                      className="pr-6"
                      font="mono"
                      inputMode="decimal"
                      value={weight}
                      onChange={(e) => setWeight(e.target.value)}
                      placeholder="—"
                    />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                      %
                    </span>
                  </div>
                </label>
              </div>
            )}

            <div className="grid grid-cols-[1fr_9rem] gap-3">
              <div className="space-y-1">
                <span className="block text-xs font-medium text-foreground">Due</span>
                <DatePicker label="Due date" value={date} onChange={setDate} today={today} />
              </div>
              <div className="space-y-1">
                <span className="block text-xs font-medium text-foreground">Time</span>
                <TimeSelect label="Due time" value={date ? time : null} onChange={setTime} />
              </div>
            </div>

            {error && (
              <Alert variant="error">
                <AlertCircle />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </DialogPanel>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAddDialog(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : addDialog === "assessment" ? "Add assessment" : "Add task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
