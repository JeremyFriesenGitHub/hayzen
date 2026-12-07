import type { CourseMaterial, MaterialAnnotation } from "@hayzen/contracts";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { AlertCircle, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { pageAspect, PdfPage, usePdfPage } from "~/pdf/PdfPage";
import { usePdfDocument } from "~/pdf/usePdfDocument";
import type { Point } from "./ink";
import { InkSurface, type FinishedStroke, type Tool } from "./InkSurface";
import { PageStack, type PageStackHandle } from "./PageStack";

export interface WritingProps {
  readonly annotations: ReadonlyArray<MaterialAnnotation>;
  readonly tool: Tool;
  readonly fingerDraws: boolean;
  readonly onStroke: (page: number, stroke: FinishedStroke) => void;
  readonly onErase: (onPage: ReadonlyArray<MaterialAnnotation>, at: Point, aspect: number) => void;
  readonly onVisiblePage: (page: number) => void;
  readonly handleRef: (handle: PageStackHandle | null) => void;
}

function useByPage(annotations: ReadonlyArray<MaterialAnnotation>) {
  return useMemo(() => {
    const map = new Map<number, MaterialAnnotation[]>();
    for (const a of annotations) {
      const list = map.get(a.pageNumber) ?? [];
      list.push(a);
      map.set(a.pageNumber, list);
    }
    return map;
  }, [annotations]);
}

const NONE: ReadonlyArray<MaterialAnnotation> = [];

/** A lecture PDF or image as pages to write on, drawn by Hayzen's own renderer. */
export function MaterialDocument({ material, fileUrl, ...writing }: WritingProps & { readonly material: CourseMaterial; readonly fileUrl: string }) {
  if (material.mimeType.startsWith("image/")) return <ImageDocument fileUrl={fileUrl} {...writing} />;
  return <PdfDocument fileUrl={fileUrl} {...writing} />;
}

function PdfDocument({ fileUrl, ...writing }: WritingProps & { readonly fileUrl: string }) {
  const pdf = usePdfDocument(fileUrl);
  const [aspects, setAspects] = useState<ReadonlyMap<number, number>>(new Map());
  const first = usePdfPage(pdf.doc, 1);
  const fallback = pageAspect(first);
  const noteAspect = useCallback((n: number, a: number) => {
    setAspects((prev) => (Math.abs((prev.get(n) ?? 0) - a) < 0.001 ? prev : new Map(prev).set(n, a)));
  }, []);
  const [penDown, setPenDown] = useState(false);
  const byPage = useByPage(writing.annotations);

  if (pdf.status === "error") return <Notice error>{pdf.message}</Notice>;
  if (!pdf.doc) return <Notice><Loader2 className="size-4 animate-spin" /> Opening…</Notice>;
  const doc = pdf.doc;
  return (
    <PageStack
      count={doc.numPages}
      aspectOf={(n) => aspects.get(n) ?? fallback}
      penDown={penDown}
      onVisiblePage={writing.onVisiblePage}
      handleRef={writing.handleRef}
      renderPage={(n, width, near) =>
        near ? (
          <PdfStackPage doc={doc} n={n} width={width} onAspect={noteAspect} onPage={byPage.get(n) ?? NONE} writing={writing} setPenDown={setPenDown} />
        ) : (
          <div className="size-full bg-white" />
        )
      }
    />
  );
}

function PdfStackPage({
  doc,
  n,
  width,
  onAspect,
  onPage,
  writing,
  setPenDown,
}: {
  readonly doc: PDFDocumentProxy;
  readonly n: number;
  readonly width: number;
  readonly onAspect: (n: number, aspect: number) => void;
  readonly onPage: ReadonlyArray<MaterialAnnotation>;
  readonly writing: WritingProps;
  readonly setPenDown: (down: boolean) => void;
}) {
  const page = usePdfPage(doc, n);
  const aspect = pageAspect(page);
  useEffect(() => {
    if (page) onAspect(n, aspect);
  }, [page, n, aspect, onAspect]);
  const height = Math.round(width * aspect);
  return (
    <PdfPage page={page} width={width}>
      <InkSurface
        annotations={onPage}
        width={width}
        height={height}
        tool={writing.tool}
        fingerDraws={writing.fingerDraws}
        onStroke={(s) => writing.onStroke(n, s)}
        onErase={(p) => writing.onErase(onPage, p, aspect)}
        onPenDown={setPenDown}
      />
    </PdfPage>
  );
}

function ImageDocument({ fileUrl, ...writing }: WritingProps & { readonly fileUrl: string }) {
  const [aspect, setAspect] = useState(0.75);
  const [penDown, setPenDown] = useState(false);
  const byPage = useByPage(writing.annotations);
  const onPage = byPage.get(1) ?? NONE;
  return (
    <PageStack
      count={1}
      aspectOf={() => aspect}
      penDown={penDown}
      onVisiblePage={writing.onVisiblePage}
      handleRef={writing.handleRef}
      renderPage={(_n, width) => (
        <div className="relative size-full bg-white">
          <img
            src={fileUrl}
            alt=""
            draggable={false}
            onLoad={(e) => setAspect(e.currentTarget.naturalHeight / Math.max(1, e.currentTarget.naturalWidth))}
            className="absolute inset-0 size-full object-contain"
          />
          <InkSurface
            annotations={onPage}
            width={width}
            height={Math.round(width * aspect)}
            tool={writing.tool}
            fingerDraws={writing.fingerDraws}
            onStroke={(s) => writing.onStroke(1, s)}
            onErase={(p) => writing.onErase(onPage, p, aspect)}
            onPenDown={setPenDown}
          />
        </div>
      )}
    />
  );
}

export function Notice({ children, error = false }: { readonly children: ReactNode; readonly error?: boolean }) {
  return (
    <div className={`hz-desk flex flex-1 items-center justify-center gap-2 p-8 text-sm ${error ? "text-destructive-foreground" : "text-muted-foreground"}`}>
      {error && <AlertCircle className="size-4" />}
      {children}
    </div>
  );
}
