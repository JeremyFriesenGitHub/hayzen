import { Dialog } from "@base-ui/react/dialog";
import { Popover } from "@base-ui/react/popover";
import { Select as BaseSelect } from "@base-ui/react/select";
import { Slider as BaseSlider } from "@base-ui/react/slider";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { IsoDate } from "@hayzen/contracts";
import { addCalendarDays } from "@hayzen/core";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cx, formatDay, weekdayOf, WEEK_ORDER } from "~/lib/format";

// ── Switch ───────────────────────────────────────────────────────────────────
export function Switch(props: {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly label: string;
  readonly disabled?: boolean;
}) {
  return (
    <BaseSwitch.Root
      checked={props.checked}
      onCheckedChange={(c) => props.onCheckedChange(c)}
      disabled={props.disabled ?? false}
      aria-label={props.label}
      className="relative inline-flex h-6 w-11 flex-none items-center rounded-full border border-rule-strong bg-oat p-0.5 transition-colors duration-150 data-[checked]:border-ink data-[checked]:bg-ink data-[disabled]:opacity-50"
    >
      <BaseSwitch.Thumb className="block size-[18px] rounded-full bg-paper shadow-[0_1px_2px_rgb(38_34_28/0.3)] transition-transform duration-150 data-[checked]:translate-x-5" />
    </BaseSwitch.Root>
  );
}

// ── Select ───────────────────────────────────────────────────────────────────
export interface SelectOption<V extends string> {
  readonly value: V;
  readonly label: ReactNode;
}

export function Select<V extends string>(props: {
  readonly value: V;
  readonly onChange: (value: V) => void;
  readonly options: ReadonlyArray<SelectOption<V>>;
  readonly label: string;
  readonly className?: string;
  readonly disabled?: boolean;
}) {
  return (
    <BaseSelect.Root
      value={props.value}
      items={props.options.map((o) => ({ value: o.value, label: o.label }))}
      onValueChange={(v) => {
        if (v !== null) props.onChange(v as V);
      }}
      disabled={props.disabled ?? false}
    >
      <BaseSelect.Trigger
        aria-label={props.label}
        className={cx(
          "field flex items-center justify-between gap-2 text-left data-[popup-open]:border-hl-ink",
          props.className,
        )}
      >
        <BaseSelect.Value className="truncate" />
        <BaseSelect.Icon className="flex text-pencil">
          <ChevronDown size={15} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} alignItemWithTrigger={false} className="z-50 outline-none">
          <BaseSelect.Popup className="popup max-h-[min(320px,var(--available-height))] min-w-[var(--anchor-width)] overflow-y-auto p-1">
            {props.options.map((o) => (
              <BaseSelect.Item key={o.value} value={o.value} className="menu-item justify-between pr-2">
                <BaseSelect.ItemText>{o.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator className="flex">
                  <Check size={14} />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

// ── Slider ───────────────────────────────────────────────────────────────────
export function Slider(props: {
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly label: string;
}) {
  return (
    <BaseSlider.Root
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      onValueChange={(v) => props.onChange(typeof v === "number" ? v : (v as readonly number[])[0] ?? props.min)}
      aria-label={props.label}
      className="w-full"
    >
      <BaseSlider.Control className="flex h-6 w-full touch-none items-center">
        <BaseSlider.Track className="relative h-1.5 w-full rounded-full bg-rule">
          <BaseSlider.Indicator className="rounded-full bg-hl-ink" />
          <BaseSlider.Thumb
            aria-label={props.label}
            className="size-[18px] rounded-full border-2 border-hl-ink bg-paper shadow-[0_1px_3px_rgb(38_34_28/0.25)] outline-none transition-shadow focus-visible:shadow-[0_0_0_4px_var(--color-hl)] data-[dragging]:shadow-[0_0_0_6px_var(--color-hl)]"
          />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  );
}

// ── Date picker: a paper month page, never the browser default ─────────────────
function monthGrid(anchor: IsoDate): IsoDate[] {
  const first = `${anchor.slice(0, 7)}-01` as IsoDate;
  const lead = WEEK_ORDER.indexOf(weekdayOf(first));
  const start = addCalendarDays(first, -lead);
  return Array.from({ length: 42 }, (_, i) => addCalendarDays(start, i));
}

function shiftMonth(anchor: IsoDate, delta: number): IsoDate {
  const [y, m] = anchor.split("-").map(Number);
  const total = (y ?? 2026) * 12 + ((m ?? 1) - 1) + delta;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  return `${yy}-${String(mm).padStart(2, "0")}-01`;
}

export function DatePicker(props: {
  readonly value: IsoDate | null;
  readonly onChange: (value: IsoDate | null) => void;
  readonly today: IsoDate;
  readonly label: string;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<IsoDate>(props.value ?? props.today);
  const month = view.slice(0, 7);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setView(props.value ?? props.today);
      }}
    >
      <Popover.Trigger aria-label={props.label} className="field flex items-center gap-2 text-left data-[popup-open]:border-hl-ink">
        <CalendarDays size={15} className="flex-none text-pencil" />
        <span className={cx("nums truncate", !props.value && "text-pencil")}>
          {props.value ? formatDay(props.value, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "No date"}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-50">
          <Popover.Popup className="popup w-[272px] p-3">
            <div className="mb-2 flex items-center justify-between">
              <button type="button" className="btn btn-ghost btn-sm px-1.5" aria-label="Previous month" onClick={() => setView(shiftMonth(view, -1))}>
                <ChevronLeft size={16} />
              </button>
              <span className="font-title text-lg">{formatDay(`${month}-15`, { month: "long", year: "numeric" })}</span>
              <button type="button" className="btn btn-ghost btn-sm px-1.5" aria-label="Next month" onClick={() => setView(shiftMonth(view, 1))}>
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center">
              {WEEK_ORDER.map((d) => (
                <span key={d} className="eyebrow py-1 text-[0.62rem]">
                  {d.slice(0, 2)}
                </span>
              ))}
              {monthGrid(view).map((d) => {
                const selected = d === props.value;
                const inMonth = d.startsWith(month);
                return (
                  <button
                    type="button"
                    key={d}
                    onClick={() => {
                      props.onChange(d);
                      setOpen(false);
                    }}
                    aria-label={formatDay(d, { weekday: "long", month: "long", day: "numeric" })}
                    aria-pressed={selected}
                    className={cx(
                      "nums h-8 rounded-md text-[0.82rem] transition-colors",
                      selected ? "bg-ink font-semibold text-paper" : "hover:bg-hl hover:text-hl-ink",
                      !selected && !inMonth && "text-rule-strong",
                      !selected && d === props.today && "font-bold text-hl-ink underline decoration-2 underline-offset-4",
                    )}
                  >
                    {Number(d.slice(8))}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between border-t border-rule pt-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { props.onChange(props.today); setOpen(false); }}>
                Today
              </button>
              {props.value && (
                <button type="button" className="btn btn-ghost btn-sm text-pencil" onClick={() => { props.onChange(null); setOpen(false); }}>
                  Clear
                </button>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const TIME_SLOTS: ReadonlyArray<SelectOption<string>> = [
  { value: "none", label: "No time" },
  ...Array.from({ length: 34 }, (_, i) => {
    const mins = 7 * 60 + i * 30;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const value = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    const label = `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
    return { value, label };
  }),
  { value: "23:59", label: "11:59 PM" },
];

export function TimeSelect(props: { readonly value: string | null; readonly onChange: (v: string | null) => void; readonly label: string }) {
  return (
    <Select
      label={props.label}
      value={props.value ?? "none"}
      options={TIME_SLOTS}
      onChange={(v) => props.onChange(v === "none" ? null : v)}
    />
  );
}

// ── Sheet: a paper dialog ────────────────────────────────────────────────────
export function Sheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly width?: string;
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={(o) => props.onOpenChange(o)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-[rgb(38_34_28/0.28)] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          className={cx(
            "sheet fixed left-1/2 top-[12vh] z-50 max-h-[80vh] w-[calc(100vw-2rem)] -translate-x-1/2 overflow-y-auto p-6 shadow-[var(--shadow-pop)] outline-none transition-[opacity,transform] duration-200 data-[ending-style]:translate-y-1 data-[ending-style]:opacity-0 data-[starting-style]:translate-y-1 data-[starting-style]:opacity-0",
            props.width ?? "max-w-[460px]",
          )}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="font-title text-[1.7rem] leading-tight">{props.title}</Dialog.Title>
              {props.description && (
                <Dialog.Description className="mt-1 text-sm text-pencil">{props.description}</Dialog.Description>
              )}
            </div>
            <Dialog.Close className="btn btn-ghost btn-sm -mr-2 -mt-1 px-1.5" aria-label="Close">
              <X size={17} />
            </Dialog.Close>
          </div>
          {props.children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function FieldLabel(props: { readonly label: string; readonly children: ReactNode; readonly hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[0.8rem] font-semibold text-ink-soft">{props.label}</span>
      {props.children}
      {props.hint && <span className="mt-1 block text-xs text-pencil">{props.hint}</span>}
    </label>
  );
}
