import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useT } from '@/i18n';
import { clearFindHighlights, highlightInPage } from './find';

export function FindBar({
  document,
  onNavigate,
  onClose,
}: {
  document: PDFDocumentProxy | null;
  onNavigate: (page: number) => void;
  onClose: () => void;
}) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const [index, setIndex] = useState(0);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    return () => clearFindHighlights();
  }, []);

  useEffect(() => {
    if (!document || !query.trim()) {
      setPages([]);
      setIndex(0);
      clearFindHighlights();
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const handle = window.setTimeout(() => {
      void (async () => {
        const needle = query.trim().toLowerCase();
        const found: number[] = [];
        for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
          if (cancelled) return;
          const page = await document.getPage(pageNumber);
          const content = await page.getTextContent();
          const text = content.items
            .map((item) => {
              const candidate = item as unknown as { str?: unknown };
              return typeof candidate.str === 'string' ? candidate.str : '';
            })
            .join(' ')
            .toLowerCase();
          if (text.includes(needle)) found.push(pageNumber);
          if (found.length >= 500) break;
        }
        if (cancelled) return;
        setPages(found);
        setIndex(0);
        setSearching(false);
      })();
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [document, query]);

  useEffect(() => {
    const page = pages[index];
    if (!page) {
      clearFindHighlights();
      return;
    }
    onNavigate(page);
    const timer = window.setTimeout(() => {
      const pageElement = documentQuery(page);
      if (pageElement) highlightInPage(pageElement, query);
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, index, query]);

  const step = (direction: 1 | -1) => {
    if (pages.length === 0) return;
    const next = (index + direction + pages.length) % pages.length;
    setIndex(next);
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') step(event.shiftKey ? -1 : 1);
          if (event.key === 'Escape') {
            onClose();
          }
        }}
        placeholder={t('find.placeholder')}
        className="h-6 w-64 rounded-sm border border-line bg-surface px-2 text-[12px] text-ink outline-none placeholder:text-ink-3 focus:border-accent"
      />
      <span className="min-w-16 text-[11.5px] text-ink-3">
        {searching
          ? t('common.loading')
          : pages.length === 0
            ? query.trim()
              ? t('find.noResults')
              : ''
            : t('find.results', { index: index + 1, total: pages.length })}
      </span>
      <button
        type="button"
        aria-label={t('find.prev')}
        className="rounded-sm p-1 text-ink-2 hover:bg-surface-3"
        onClick={() => step(-1)}
        disabled={pages.length === 0}
      >
        <ChevronUp size={13} />
      </button>
      <button
        type="button"
        aria-label={t('find.next')}
        className="rounded-sm p-1 text-ink-2 hover:bg-surface-3"
        onClick={() => step(1)}
        disabled={pages.length === 0}
      >
        <ChevronDown size={13} />
      </button>
      <div className="flex-1" />
      <button
        type="button"
        aria-label={t('find.close')}
        className="rounded-sm p-1 text-ink-2 hover:bg-surface-3"
        onClick={onClose}
      >
        <X size={13} />
      </button>
    </div>
  );
}

function documentQuery(pageNumber: number): HTMLElement | null {
  return window.document.querySelector<HTMLElement>(
    `[data-page-index="${pageNumber - 1}"]`,
  );
}
