import type { CourseId, CourseMaterial, MaterialId } from "@hayzen/contracts";
import { CloudDownload, FileImage, FileText, Headphones, Loader2, Upload } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { cx } from "~/lib/format";
import { formatBytes, materialContextItem, setDragContext } from "~/lib/studyContext";
import { useHayzen, useStudy } from "~/state/store";

export function MaterialIcon({ material, className }: { readonly material: Pick<CourseMaterial, "mimeType">; readonly className?: string }) {
  const cls = cx("size-3.5 shrink-0", className);
  if (material.mimeType.startsWith("image/")) return <FileImage className={cls} />;
  if (material.mimeType.startsWith("audio/")) return <Headphones className={cls} />;
  return <FileText className={cls} />;
}

export function materialMeta(m: CourseMaterial): string {
  const parts: string[] = [];
  if (m.downloadState === "metadata") parts.push("Not downloaded");
  else if (m.downloadState === "downloading") parts.push("Downloading…");
  else if (m.downloadState === "error") parts.push("Download failed");
  if (m.pageCount > 0) parts.push(`${m.pageCount} page${m.pageCount === 1 ? "" : "s"}`);
  if (m.byteSize > 0) parts.push(formatBytes(m.byteSize));
  return parts.join(" · ");
}

/** A material row: click opens it in the Side View, drag attaches it to the AI composer. */
export function MaterialRow({ material, className, trailing }: { readonly material: CourseMaterial; readonly className?: string; readonly trailing?: ReactNode }) {
  const { openMaterialTab, sideView } = useStudy();
  const { semester } = useHayzen();
  const course = semester?.courses.find((c) => c.id === material.courseId);
  const active = sideView.open && sideView.activeTabId === `material:${material.id}`;
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(e) => setDragContext(e, materialContextItem(material, course))}
      onClick={() => openMaterialTab(material.id as MaterialId)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openMaterialTab(material.id as MaterialId);
        }
      }}
      title={`${material.title}\n${material.modulePath ? `${material.modulePath}\n` : ""}Drag onto the composer to ask about it`}
      className={cx(
        "group/mat flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active && "bg-accent",
        className,
      )}
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-md border border-border/70 bg-card text-muted-foreground">
        {material.downloadState === "metadata" ? <CloudDownload className="size-3.5" /> : <MaterialIcon material={material} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.8125rem] font-medium text-foreground">{material.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {material.fileName}
          {materialMeta(material) ? ` · ${materialMeta(material)}` : ""}
        </span>
      </span>
      {trailing}
    </div>
  );
}

/** Hidden file input + button: imports into `courseId` (if any) and opens the first file. */
export function ImportButton({
  courseId,
  label = "Import",
  size = "xs",
  variant = "outline",
  className,
  onError,
}: {
  readonly courseId?: CourseId;
  readonly label?: string;
  readonly size?: "xs" | "sm";
  readonly variant?: "outline" | "ghost";
  readonly className?: string;
  readonly onError?: (message: string | null) => void;
}) {
  const { importFiles, openMaterialTab } = useStudy();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".pdf,.md,.markdown,.txt,.csv,.json,.tex,.png,.jpg,.jpeg,.gif,.webp,.docx,.pptx"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length === 0) return;
          setBusy(true);
          onError?.(null);
          void importFiles(files, courseId)
            .then((res) => {
              const first = res.imported[0];
              if (first) openMaterialTab(first.id);
              if (res.errors.length > 0) onError?.(res.errors.join(" "));
            })
            .finally(() => setBusy(false));
        }}
      />
      <Button size={size} variant={variant} className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="animate-spin" /> : <Upload />}
        {label}
      </Button>
    </>
  );
}
