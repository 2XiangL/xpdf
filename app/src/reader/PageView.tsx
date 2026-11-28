import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';
import type { CSSProperties } from 'react';
import { pdfjsLib } from '@/pdf/pdfjs';
import { installSelectionSentinel } from '@/pdf/textLayerSelection';
import { registerPageLines } from '@/pdf/pageTextRegistry';
import { buildLines, type PdfTextItem } from '@/pdf/text';

export interface PageDimensions {
  width: number;
  height: number;
}

interface PageViewProps {
  docId: string;
  document: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  dimensions: PageDimensions;
}

const textLayerStyle = (scale: number): CSSProperties =>
  ({
    '--total-scale-factor': String(scale),
  }) as CSSProperties;

export function PageView({
  docId,
  document,
  pageNumber,
  scale,
  dimensions,
}: PageViewProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [viewport, setViewport] = useState<PageViewport | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void document.getPage(pageNumber).then((loadedPage) => {
      if (!cancelled) setPage(loadedPage);
    });
    return () => {
      cancelled = true;
    };
  }, [document, pageNumber]);

  useEffect(() => {
    if (!page) return;
    setViewport(page.getViewport({ scale }));
  }, [page, scale]);

  useEffect(() => {
    const element = pageRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: '800px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const textContainer = textLayerRef.current;
    if (!visible || !page || !viewport || !canvas || !textContainer) return;

    let cancelled = false;
    // A viewport change rebuilds the layer from scratch. Appending a second
    // pdf.js TextLayer into the existing container (as this used to) leaves the
    // old spans behind, so text is duplicated and selection anchors go stale.
    textContainer.replaceChildren();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const renderTask = page.render({
      canvas,
      viewport,
      transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
    });
    renderTask.promise.catch(() => undefined);

    const textLayer = new pdfjsLib.TextLayer({
      textContentSource: page.streamTextContent(),
      container: textContainer,
      viewport,
    });
    let detachSentinel: (() => void) | null = null;
    textLayer
      .render()
      .then(() => {
        if (cancelled) return;
        detachSentinel = installSelectionSentinel(textContainer);
      })
      .catch(() => undefined);

    void page
      .getTextContent()
      .then((content) => {
        if (cancelled) return;
        registerPageLines(
          docId,
          pageNumber - 1,
          buildLines(content.items as unknown as PdfTextItem[], viewport),
        );
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      detachSentinel?.();
      renderTask.cancel();
      textLayer.cancel();
    };
  }, [visible, page, viewport, docId, pageNumber]);

  const width = dimensions.width * scale;
  const height = dimensions.height * scale;

  return (
    <div
      ref={pageRef}
      data-page-index={pageNumber - 1}
      className="pdf-page relative mx-auto bg-white page-shadow"
      style={{ width, height }}
    >
      <canvas ref={canvasRef} className="block" />
      <div
        ref={textLayerRef}
        className="textLayer"
        style={textLayerStyle(scale)}
      />
    </div>
  );
}
