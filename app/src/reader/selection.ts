import { getPageLines } from '@/pdf/pageTextRegistry';
import { paragraphAt } from '@/pdf/text';

export interface PendingSelection {
  text: string;
  pageIndex: number;
  spansPages: boolean;
  paragraph: string | null;
  anchor: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null;
}

function closestPage(node: Node | null, content: HTMLElement): HTMLElement | null {
  let element: Element | null =
    node instanceof Element ? node : (node?.parentElement ?? null);
  while (element && element !== content) {
    if (element instanceof HTMLElement && element.dataset.pageIndex !== undefined) {
      return element;
    }
    element = element.parentElement;
  }
  return null;
}

export function readSelection(
  content: HTMLElement,
  docId: string,
): PendingSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const range = selection.getRangeAt(0);
  const startPage = closestPage(range.startContainer, content);
  const endPage = closestPage(range.endContainer, content);
  if (!startPage) return null;

  const startIndex = Number(startPage.dataset.pageIndex ?? '0');
  const spansPages = startPage !== endPage;

  const contentRect = content.getBoundingClientRect();
  const pageRect = startPage.getBoundingClientRect();
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 1 && rect.height > 1,
  );
  const firstRect = rects[0];

  let anchor: PendingSelection['anchor'] = null;
  if (firstRect) {
    anchor = {
      left: Math.max(0, firstRect.left - contentRect.left),
      top: Math.max(0, firstRect.top - contentRect.top),
      width: Math.max(120, firstRect.width),
      height: firstRect.height,
    };
  } else if (pageRect) {
    anchor = {
      left: Math.max(0, pageRect.left - contentRect.left),
      top: Math.max(0, pageRect.top - contentRect.top),
      width: Math.min(pageRect.width, 280),
      height: 20,
    };
  }

  let paragraph: string | null = null;
  if (!spansPages && firstRect) {
    const lines = getPageLines(docId, startIndex);
    if (lines && lines.length > 0) {
      const localY = firstRect.top - pageRect.top;
      paragraph = paragraphAt(lines, localY);
    }
  }

  return { text, pageIndex: startIndex, spansPages, paragraph, anchor };
}

export function clearDomSelection(): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
}
