import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useT } from '@/i18n';

interface OutlineNode {
  title: string;
  dest: unknown;
  items?: OutlineNode[];
}

async function resolveDestinationPage(
  document: PDFDocumentProxy,
  dest: unknown,
): Promise<number | null> {
  let destination = dest;
  if (typeof destination === 'string') {
    destination = await document.getDestination(destination);
  }
  if (!Array.isArray(destination) || destination.length === 0) return null;
  const reference = destination[0];
  if (typeof reference === 'number') return reference + 1;
  if (reference && typeof reference === 'object') {
    try {
      const index = await document.getPageIndex(reference as never);
      return index + 1;
    } catch {
      return null;
    }
  }
  return null;
}

function Thumbnail({
  document,
  pageNumber,
  active,
  onSelect,
}: {
  document: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onSelect: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = buttonRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let cancelRender: (() => void) | null = null;
    void document
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = 104 / base.width;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const task = page.render({
          canvas,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
        });
        task.promise.catch(() => undefined);
        cancelRender = () => task.cancel();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      cancelRender?.();
    };
  }, [visible, document, pageNumber]);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onSelect}
      className="flex w-full flex-col items-center gap-1 rounded-sm p-1 hover:bg-surface-2"
    >
      <span
        className={`block overflow-hidden rounded-[3px] bg-white ${
          active ? 'ring-2 ring-accent' : 'border border-line'
        }`}
      >
        <canvas ref={canvasRef} className="block bg-white" style={{ width: 104, minHeight: 128 }} />
      </span>
      <span
        className={`text-[11px] tabular-nums ${
          active ? 'font-medium text-accent' : 'text-ink-3'
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
}

function OutlineList({
  nodes,
  document,
  onSelectPage,
  depth = 0,
}: {
  nodes: OutlineNode[];
  document: PDFDocumentProxy;
  onSelectPage: (page: number) => void;
  depth?: number;
}) {
  return (
    <ul className="flex flex-col">
      {nodes.map((node, index) => (
        <li key={`${depth}-${index}-${node.title}`}>
          <button
            type="button"
            className="block w-full truncate rounded-sm py-1 pr-2 text-left text-[12px] text-ink-2 hover:bg-surface-2 hover:text-ink"
            style={{ paddingLeft: 8 + depth * 14 }}
            title={node.title}
            onClick={() => {
              void resolveDestinationPage(document, node.dest).then((page) => {
                if (page) onSelectPage(page);
              });
            }}
          >
            {node.title}
          </button>
          {node.items && node.items.length > 0 ? (
            <OutlineList
              nodes={node.items}
              document={document}
              onSelectPage={onSelectPage}
              depth={depth + 1}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function Sidebar({
  document,
  currentPage,
  onSelectPage,
}: {
  document: PDFDocumentProxy;
  currentPage: number;
  onSelectPage: (page: number) => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<'thumbnails' | 'outline'>('thumbnails');
  const [outline, setOutline] = useState<OutlineNode[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void document
      .getOutline()
      .then((items) => {
        if (!cancelled) setOutline((items as OutlineNode[] | null) ?? []);
      })
      .catch(() => {
        if (!cancelled) setOutline([]);
      });
    return () => {
      cancelled = true;
    };
  }, [document]);

  const hasOutline = (outline?.length ?? 0) > 0;
  const activeTab = tab === 'outline' && hasOutline ? 'outline' : 'thumbnails';

  return (
    <aside className="flex h-full w-56 shrink-0 flex-col border-r border-line bg-surface">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line px-2">
        <button
          type="button"
          className={`rounded-sm px-2 py-1 text-[11.5px] ${
            activeTab === 'thumbnails' ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-2'
          }`}
          onClick={() => setTab('thumbnails')}
        >
          {t('reader.sidebar.thumbnails')}
        </button>
        {hasOutline ? (
          <button
            type="button"
            className={`rounded-sm px-2 py-1 text-[11.5px] ${
              activeTab === 'outline' ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-2'
            }`}
            onClick={() => setTab('outline')}
          >
            {t('reader.sidebar.outline')}
          </button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-1.5">
        {activeTab === 'thumbnails' ? (
          <div className="flex flex-col gap-1">
            {Array.from({ length: document.numPages }, (_, index) => (
              <Thumbnail
                key={index + 1}
                document={document}
                pageNumber={index + 1}
                active={currentPage === index + 1}
                onSelect={() => onSelectPage(index + 1)}
              />
            ))}
          </div>
        ) : hasOutline ? (
          <OutlineList nodes={outline ?? []} document={document} onSelectPage={onSelectPage} />
        ) : (
          <p className="px-2 py-3 text-[11.5px] text-ink-3">{t('reader.sidebar.noOutline')}</p>
        )}
      </div>
    </aside>
  );
}
