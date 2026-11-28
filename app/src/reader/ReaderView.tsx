import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  PanelLeft,
  Search,
  Settings2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getLoadedDocument } from './documents';
import { PageView, type PageDimensions } from './PageView';
import { Sidebar } from './Sidebar';
import { FindBar } from './FindBar';
import { SelectionAction } from './SelectionAction';
import { readSelection, clearDomSelection, type PendingSelection } from './selection';
import { resolveSelectionActionPlacement } from './selectionPlacement';
import { useReaderStore } from './store';
import { useRecentsStore } from '@/recents/store';
import { useT } from '@/i18n';
import { translationSession } from '@/translation/useTranslationSession';
import { useAppStore } from '@/app/store';
import { notify } from '@/app/notify';
import { platform } from '@/platform';
import { openDocument } from '@/app/openDocument';
import { IconButton } from '@/ui/controls';

const PAGE_GAP = 16;
const CONTENT_PADDING = 24;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function ReaderView() {
  const t = useT();
  const tabs = useReaderStore((state) => state.tabs);
  const activeTabId = useReaderStore((state) => state.activeTabId);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const setActiveTab = useReaderStore((state) => state.setActiveTab);
  const closeTab = useReaderStore((state) => state.closeTab);
  const updateTab = useReaderStore((state) => state.updateTab);
  const navigate = useAppStore((state) => state.navigate);
  const openSettings = useAppStore((state) => state.openSettings);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const suppressScrollSync = useRef(false);

  const [document_, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [dimensions, setDimensions] = useState<PageDimensions[]>([]);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [selection, setSelection] = useState<PendingSelection | null>(null);
  const [scrollPosition, setScrollPosition] = useState({ left: 0, top: 0 });
  const [actionSize, setActionSize] = useState({ width: 96, height: 32 });
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [findOpen, setFindOpen] = useState(false);
  const [pageInput, setPageInput] = useState('1');

  const docId = activeTab?.docId ?? null;

  useEffect(() => {
    if (tabs.length === 0 && useAppStore.getState().route === 'reader') {
      // Closing the last document ends the translation and its pin mode.
      translationSession.lastDocumentClosed();
      navigate('home');
    }
  }, [tabs.length, navigate]);

  useEffect(() => {
    if (!docId) {
      setDocument(null);
      setDimensions([]);
      return;
    }
    setDocument(getLoadedDocument(docId) ?? null);
    setDimensions([]);
  }, [docId]);

  useEffect(() => {
    if (!document_) return;
    let cancelled = false;
    void Promise.all(
      Array.from({ length: document_.numPages }, (_, index) =>
        document_.getPage(index + 1).then((page) => {
          const viewport = page.getViewport({ scale: 1 });
          return { width: viewport.width, height: viewport.height };
        }),
      ),
    ).then((result) => {
      if (!cancelled) setDimensions(result);
    });
    return () => {
      cancelled = true;
    };
  }, [document_]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setContainerSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!activeTab) return;
    useRecentsStore.getState().updateLastPage(activeTab.docId, activeTab.currentPage);
  }, [activeTab?.docId, activeTab?.currentPage, activeTab]);

  const maxPageWidth = useMemo(() => {
    if (dimensions.length === 0) return 612;
    return Math.max(...dimensions.map((page) => page.width));
  }, [dimensions]);

  const currentDimensions = activeTab
    ? dimensions[activeTab.currentPage - 1]
    : undefined;

  const scale = useMemo(() => {
    if (!activeTab || dimensions.length === 0) return 1;
    if (activeTab.zoomMode === 'fit-width') {
      const available = Math.max(320, containerSize.width - CONTENT_PADDING * 2);
      return clamp(available / maxPageWidth, 0.5, 4);
    }
    if (activeTab.zoomMode === 'fit-page' && currentDimensions) {
      const available = Math.max(240, containerSize.height - CONTENT_PADDING * 2);
      return clamp(available / currentDimensions.height, 0.5, 4);
    }
    return clamp(activeTab.zoom, 0.5, 4);
  }, [activeTab, dimensions.length, containerSize, maxPageWidth, currentDimensions]);

  const zoomMode = activeTab?.zoomMode ?? null;

  useEffect(() => {
    // A tab or document switch invalidates a transient window; a pinned stage
    // stays with the reading session. It also clears a selection from the
    // document that is no longer active.
    translationSession.documentChanged();
    setSelection(null);
    clearDomSelection();
  }, [activeTabId]);

  useEffect(() => {
    // A zoom or fit-width reflow rebuilds the text layer, so any range in it is
    // stale. The floating window is viewport-fixed and is left untouched.
    setSelection(null);
    clearDomSelection();
  }, [scale, zoomMode]);

  useEffect(() => {
    if (!activeTab) return;
    const input = String(activeTab.currentPage);
    setPageInput((previous) => (previous === input ? previous : input));
  }, [activeTab?.currentPage, activeTab]);

  const pageOffsets = useMemo(() => {
    const offsets: number[] = [];
    let accumulator = 0;
    for (const pageDimension of dimensions) {
      offsets.push(accumulator);
      accumulator += pageDimension.height * scale + PAGE_GAP;
    }
    return offsets;
  }, [dimensions, scale]);

  const scrollToPage = useCallback(
    (pageNumber: number) => {
      if (!activeTab || pageOffsets.length === 0) return;
      const target = clamp(pageNumber, 1, activeTab.pageCount);
      const container = scrollRef.current;
      const offset = pageOffsets[target - 1] ?? 0;
      if (container) {
        suppressScrollSync.current = true;
        container.scrollTo({ top: Math.max(0, offset + CONTENT_PADDING - 8) });
        window.setTimeout(() => {
          suppressScrollSync.current = false;
        }, 120);
      }
      updateTab(activeTab.id, { currentPage: target });
      setPageInput(String(target));
    },
    [activeTab, pageOffsets, updateTab],
  );

  const positionedTabRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeTab || pageOffsets.length === 0) return;
    if (positionedTabRef.current === activeTab.id) return;
    positionedTabRef.current = activeTab.id;
    const container = scrollRef.current;
    if (!container) return;
    const page = clamp(activeTab.currentPage, 1, pageOffsets.length);
    const offset = pageOffsets[page - 1] ?? 0;
    suppressScrollSync.current = true;
    container.scrollTo({ top: Math.max(0, offset + CONTENT_PADDING - 8) });
    window.setTimeout(() => {
      suppressScrollSync.current = false;
    }, 150);
  }, [activeTab, pageOffsets]);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    // Scrolling only repositions the selection action; it never dismisses it.
    setScrollPosition((current) =>
      current.left === container.scrollLeft && current.top === container.scrollTop
        ? current
        : { left: container.scrollLeft, top: container.scrollTop },
    );
    if (!activeTab || pageOffsets.length === 0 || suppressScrollSync.current) return;
    if (positionedTabRef.current !== activeTab.id) return;
    const scrollTop = container.scrollTop - CONTENT_PADDING + 80;
    let page = 1;
    for (let index = 0; index < pageOffsets.length; index += 1) {
      const offset = pageOffsets[index] ?? 0;
      if (offset <= scrollTop) page = index + 1;
      else break;
    }
    if (page !== activeTab.currentPage) {
      updateTab(activeTab.id, { currentPage: page });
    }
  }, [activeTab, pageOffsets, updateTab]);

  // Re-snapshot the live selection whenever it changes outside a drag. While a
  // pointer drag is in flight the action stays hidden; it appears once the drag
  // settles, when the selection sentinel has finished its work.
  useEffect(() => {
    if (!docId) return;
    const content = contentRef.current;
    const scroller = scrollRef.current;
    if (!content || !scroller) return;
    let pointerDown = false;
    let timer = 0;
    const snapshot = () => {
      setSelection(readSelection(content, docId, scroller));
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(snapshot, 0);
    };
    const onPointerDown = (event: PointerEvent) => {
      pointerDown = true;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[data-testid="selection-action"]')
      ) {
        return;
      }
      // Hidden while a drag runs; the pointerup snapshot brings it back.
      setSelection(null);
    };
    const onPointerEnd = () => {
      pointerDown = false;
      schedule();
    };
    const onPointerMove = (event: PointerEvent) => {
      // A release outside the window never reaches us as a pointerup.
      if (pointerDown && event.buttons === 0) onPointerEnd();
    };
    const onSelectionChange = () => {
      if (!pointerDown) schedule();
    };
    const onKeyUp = () => {
      if (!pointerDown) schedule();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerEnd, true);
    document.addEventListener('pointercancel', onPointerEnd, true);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onPointerEnd);
    // An app-window resize reflows the page under the selection without
    // rebuilding the text layer, so re-measure the end rect on resize.
    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (!pointerDown) schedule();
          });
    resizeObserver?.observe(scroller);
    return () => {
      window.clearTimeout(timer);
      resizeObserver?.disconnect();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerup', onPointerEnd, true);
      document.removeEventListener('pointercancel', onPointerEnd, true);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onPointerEnd);
    };
  }, [docId]);

  const actionPlacement = useMemo(() => {
    if (!selection) return null;
    return resolveSelectionActionPlacement({
      endRect: selection.endRect,
      viewport: containerSize,
      scroll: scrollPosition,
      action: actionSize,
    });
  }, [selection, containerSize, scrollPosition, actionSize]);

  const handleActionMeasure = useCallback(
    (size: { width: number; height: number }) => {
      setActionSize((current) =>
        current.width === size.width && current.height === size.height
          ? current
          : size,
      );
    },
    [],
  );

  const translateSelection = useCallback(() => {
    if (!selection || !activeTab) return;
    // The action is positioned inside the reader pane; the window lives in
    // viewport coordinates, so translate the action's on-screen position.
    const paneRect = paneRef.current?.getBoundingClientRect() ?? null;
    translationSession.start({
      text: selection.text,
      paragraph: selection.spansPages ? null : selection.paragraph,
      pageIndex: selection.pageIndex,
      spansPages: selection.spansPages,
      title: activeTab.title,
      anchor:
        actionPlacement && paneRect
          ? {
              left: paneRect.left + actionPlacement.left,
              top: paneRect.top + actionPlacement.top,
              width: actionSize.width,
              height: actionSize.height,
            }
          : null,
    });
    setSelection(null);
    clearDomSelection();
  }, [selection, activeTab, actionPlacement, actionSize]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target =
        event.target instanceof HTMLElement ? event.target : null;
      const isEditable = Boolean(
        target?.closest('input, textarea, select, [contenteditable="true"]'),
      );
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        translateSelection();
        return;
      }
      if (isEditable) return;
      const state = useReaderStore.getState();
      const tab = state.tabs.find((entry) => entry.id === state.activeTabId);
      if (!tab) return;
      if (event.key === 'PageDown') {
        event.preventDefault();
        scrollToPage(tab.currentPage + 1);
        return;
      }
      if (event.key === 'PageUp') {
        event.preventDefault();
        scrollToPage(tab.currentPage - 1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        scrollToPage(1);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        scrollToPage(tab.pageCount);
        return;
      }
      if (event.key === 'Escape' && selection) {
        setSelection(null);
        clearDomSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [translateSelection, selection, scrollToPage]);

  const handleOpen = async () => {
    try {
      const opened = await platform.openDocumentDialog();
      if (!opened) return;
      await openDocument(opened);
    } catch {
      notify('toast.openFailed', undefined, 'error');
    }
  };

  const applyZoom = (mode: 'fit-width' | 'fit-page') => {
    if (!activeTab) return;
    updateTab(activeTab.id, { zoomMode: mode });
  };

  const nudgeZoom = (direction: 1 | -1) => {
    if (!activeTab) return;
    const next = clamp(scale + direction * 0.1, 0.5, 4);
    updateTab(activeTab.id, { zoomMode: 'custom', zoom: Math.round(next * 100) / 100 });
  };

  if (!activeTab) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center">
          <FilePlus2 size={28} className="text-ink-3" />
          <p className="text-[13px] text-ink-2">{t('home.emptyTitle')}</p>
          <p className="max-w-sm text-[12px] text-ink-3">{t('home.emptyGesture')}</p>
          <button
            type="button"
            className="rounded-sm bg-accent px-3 py-1.5 text-[12px] font-medium text-white hover:bg-accent-hover"
            onClick={() => void handleOpen()}
          >
            {t('home.open')}
          </button>
        </div>
      </div>
    );
  }

  const contentWidth = Math.max(
    containerSize.width,
    maxPageWidth * scale + CONTENT_PADDING * 2,
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-stretch gap-1 border-b border-line bg-surface-2 px-2">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`mt-1 flex max-w-56 items-center gap-1 rounded-t-md border border-b-0 px-2 text-[12px] ${
                active
                  ? 'border-line bg-surface text-ink'
                  : 'border-transparent bg-transparent text-ink-2 hover:bg-surface-3'
              }`}
            >
              <button
                type="button"
                className="max-w-44 truncate py-1 text-left"
                onClick={() => setActiveTab(tab.id)}
                title={tab.title}
              >
                {tab.title}
              </button>
              <button
                type="button"
                className="rounded-sm p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
                aria-label={t('reader.tab.close')}
                onClick={() => closeTab(tab.id)}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="mt-1 flex h-6 w-6 items-center justify-center rounded-sm text-ink-2 hover:bg-surface-3"
          onClick={() => void handleOpen()}
          title={t('home.open')}
        >
          <FilePlus2 size={13} />
        </button>
      </div>

      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line bg-surface px-2">
        <IconButton
          label={t('reader.sidebar')}
          active={sidebarOpen}
          onClick={() => setSidebarOpen((value) => !value)}
        >
          <PanelLeft size={14} />
        </IconButton>
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton
          label={t('reader.prev')}
          disabled={activeTab.currentPage <= 1}
          onClick={() => scrollToPage(activeTab.currentPage - 1)}
        >
          <ChevronLeft size={15} />
        </IconButton>
        <input
          className="h-6 w-11 rounded-sm border border-line bg-surface text-center text-[12px] text-ink outline-none focus:border-accent"
          value={pageInput}
          aria-label={t('reader.pageInput')}
          onChange={(event) => setPageInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) scrollToPage(parsed);
            }
          }}
          onBlur={() => setPageInput(String(activeTab.currentPage))}
        />
        <span className="min-w-10 text-[11.5px] text-ink-3">
          / {activeTab.pageCount}
        </span>
        <IconButton
          label={t('reader.next')}
          disabled={activeTab.currentPage >= activeTab.pageCount}
          onClick={() => scrollToPage(activeTab.currentPage + 1)}
        >
          <ChevronRight size={15} />
        </IconButton>
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton label={t('reader.zoomOut')} onClick={() => nudgeZoom(-1)}>
          <ZoomOut size={14} />
        </IconButton>
        <span className="min-w-11 text-center text-[11.5px] tabular-nums text-ink-2">
          {Math.round(scale * 100)}%
        </span>
        <IconButton label={t('reader.zoomIn')} onClick={() => nudgeZoom(1)}>
          <ZoomIn size={14} />
        </IconButton>
        <button
          type="button"
          className={`rounded-sm px-1.5 py-1 text-[11.5px] ${
            activeTab.zoomMode === 'fit-width'
              ? 'bg-accent-soft text-accent'
              : 'text-ink-2 hover:bg-surface-3'
          }`}
          onClick={() => applyZoom('fit-width')}
        >
          {t('reader.fitWidth')}
        </button>
        <button
          type="button"
          className={`rounded-sm px-1.5 py-1 text-[11.5px] ${
            activeTab.zoomMode === 'fit-page'
              ? 'bg-accent-soft text-accent'
              : 'text-ink-2 hover:bg-surface-3'
          }`}
          onClick={() => applyZoom('fit-page')}
        >
          {t('reader.fitPage')}
        </button>
        <button
          type="button"
          className="rounded-sm px-1.5 py-1 text-[11.5px] text-ink-2 hover:bg-surface-3"
          onClick={() =>
            updateTab(activeTab.id, { zoomMode: 'custom', zoom: 1 })
          }
        >
          {t('reader.actualSize')}
        </button>
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton
          label={t('reader.find')}
          active={findOpen}
          onClick={() => setFindOpen((value) => !value)}
        >
          <Search size={14} />
        </IconButton>
        <div className="flex-1" />
        <IconButton label={t('common.settings')} onClick={() => openSettings()}>
          <Settings2 size={14} />
        </IconButton>
      </div>

      {findOpen ? (
        <FindBar
          document={document_}
          onClose={() => setFindOpen(false)}
          onNavigate={(page) => scrollToPage(page)}
        />
      ) : null}

      <div className="flex min-h-0 flex-1">
        {sidebarOpen && document_ ? (
          <Sidebar
            document={document_}
            currentPage={activeTab.currentPage}
            onSelectPage={(page) => scrollToPage(page)}
          />
        ) : null}
        <div ref={paneRef} className="relative flex min-w-0 flex-1">
          <div
            ref={scrollRef}
            className="min-w-0 flex-1 overflow-auto bg-[#eef0f3]"
            onScroll={handleScroll}
          >
            <div
              ref={contentRef}
              className="relative mx-auto flex min-h-full flex-col items-center"
              style={{ width: contentWidth, paddingTop: CONTENT_PADDING, paddingBottom: CONTENT_PADDING }}
            >
              {dimensions.length === 0 ? (
                <div className="flex h-40 items-center text-[12px] text-ink-3">
                  {t('reader.loading')}
                </div>
              ) : (
                dimensions.map((pageDimension, index) => (
                  <div
                    key={`${activeTab.docId}-${index + 1}`}
                    style={{ marginBottom: PAGE_GAP }}
                  >
                    <PageView
                      docId={activeTab.docId}
                      document={document_ as PDFDocumentProxy}
                      pageNumber={index + 1}
                      scale={scale}
                      dimensions={pageDimension}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
          {actionPlacement ? (
            <SelectionAction
              placement={actionPlacement}
              onTranslate={translateSelection}
              onMeasure={handleActionMeasure}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
