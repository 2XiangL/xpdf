import { getPageLines } from '@/pdf/pageTextRegistry';
import { paragraphAt } from '@/pdf/text';
import {
  selectionEndRect,
  type SelectionFocus,
  type SelectionRect,
} from './selectionPlacement';

export interface PendingSelection {
  text: string;
  pageIndex: number;
  spansPages: boolean;
  paragraph: string | null;
  /**
   * The range's focus line in reader scroll coordinates, for placing the
   * Translate action at the selection's end. Null when the range had no
   * drawable line (or the reader scroller is unavailable).
   */
  endRect: SelectionRect | null;
}

/**
 * The selection's focus (where the drag or keyboard extension ended), in
 * viewport coordinates. A range's end is always its document-order end, so a
 * backward drag needs the selection's own focus node; a collapsed copy there
 * reports the caret. When the caret rect is empty, the focus element's rect is
 * the fallback.
 */
function readFocusPoint(
  selection: Selection,
  range: Range,
): SelectionFocus | null {
  const focusNode = selection.focusNode ?? range.endContainer;
  const focusOffset = selection.focusNode
    ? selection.focusOffset
    : range.endOffset;
  const focusRange = document.createRange();
  try {
    focusRange.setStart(focusNode, focusOffset);
  } catch {
    return null;
  }
  focusRange.collapse(true);
  const caret = focusRange.getBoundingClientRect();
  if (caret.height > 0) {
    return { left: caret.left, top: caret.top + caret.height / 2 };
  }
  const element =
    focusNode instanceof Element ? focusNode : focusNode.parentElement;
  const rect = element?.getBoundingClientRect() ?? null;
  if (rect && rect.height > 0) {
    return { left: rect.left, top: rect.top + rect.height / 2 };
  }
  return null;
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

/**
 * Converts a client rect into the reader scroller's scroll coordinates: the
 * space the selection lives in, unaffected by how far the reader is scrolled.
 */
function toScrollRect(
  rect: SelectionRect,
  scroller: HTMLElement,
  scrollerRect: { left: number; top: number },
): SelectionRect {
  return {
    left: rect.left - scrollerRect.left + scroller.scrollLeft,
    top: rect.top - scrollerRect.top + scroller.scrollTop,
    right: rect.right - scrollerRect.left + scroller.scrollLeft,
    bottom: rect.bottom - scrollerRect.top + scroller.scrollTop,
  };
}

export function readSelection(
  content: HTMLElement,
  docId: string,
  scroller: HTMLElement | null,
): PendingSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const range = selection.getRangeAt(0);
  const startPage = closestPage(range.startContainer, content);
  const endPage = closestPage(range.endContainer, content);
  // A selection must stay inside the PDF text layers at both ends: a drag that
  // ends in the sidebar, toolbar or translation window is chrome, not text.
  if (!startPage || !endPage) return null;

  const startIndex = Number(startPage.dataset.pageIndex ?? '0');
  const spansPages = startPage !== endPage;

  const pageRect = startPage.getBoundingClientRect();
  const rangeRects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 1 && rect.height > 1,
  );
  const firstRect = rangeRects[0];
  const focus = readFocusPoint(selection, range);

  const scrollerRect = scroller?.getBoundingClientRect() ?? null;
  const endClientRect = selectionEndRect(
    rangeRects.map((rect) => ({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
    })),
    focus,
  );
  const endRect =
    endClientRect && scroller && scrollerRect
      ? toScrollRect(endClientRect, scroller, scrollerRect)
      : null;

  let paragraph: string | null = null;
  if (!spansPages && firstRect) {
    const lines = getPageLines(docId, startIndex);
    if (lines && lines.length > 0) {
      const localY = firstRect.top - pageRect.top;
      paragraph = paragraphAt(lines, localY);
    }
  }

  return { text, pageIndex: startIndex, spansPages, paragraph, endRect };
}

export function clearDomSelection(): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
}
