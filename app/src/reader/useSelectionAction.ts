import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import type { WindowAnchor } from '@/translation/windowGeometry';
import {
  clearDomSelection,
  readSelection,
  type PendingSelection,
} from './selection';
import {
  resolveSelectionActionPlacement,
  type SelectionActionPlacement,
} from './selectionPlacement';

const DEFAULT_ACTION_SIZE = { width: 96, height: 32 };

interface SelectionActionSources {
  docId: string | null;
  /** The scrolled page content that holds the PDF text layers. */
  contentRef: RefObject<HTMLElement | null>;
  /** The reader scroller; selections live in its scroll coordinates. */
  scrollerRef: RefObject<HTMLElement | null>;
  /** The reader pane the action is positioned inside. */
  paneRef: RefObject<HTMLElement | null>;
  /** The visible reader viewport, excluding scrollbars. */
  viewport: { width: number; height: number };
}

export interface SelectionActionController {
  selection: PendingSelection | null;
  placement: SelectionActionPlacement | null;
  actionSize: { width: number; height: number };
  measureAction: (size: { width: number; height: number }) => void;
  /** Clears the DOM selection highlight and the action. */
  clear: () => void;
  /** The action's current on-screen rect, in viewport coordinates. */
  anchor: () => WindowAnchor | null;
}

/**
 * Tracks the live PDF text selection and decides where its Translate action
 * sits. The action appears when a selection settles (pointer release, keyboard
 * extension) and only moves on scroll or resize; a drag in progress hides it.
 * All of the browser-specific selection mechanics live here so `ReaderView`
 * stays about page rendering and navigation.
 */
export function useSelectionAction({
  docId,
  contentRef,
  scrollerRef,
  paneRef,
  viewport,
}: SelectionActionSources): SelectionActionController {
  const [selection, setSelection] = useState<PendingSelection | null>(null);
  const [scrollPosition, setScrollPosition] = useState({ left: 0, top: 0 });
  const [actionSize, setActionSize] = useState(DEFAULT_ACTION_SIZE);

  const clear = useCallback(() => {
    setSelection(null);
    clearDomSelection();
  }, []);

  // Scrolling only repositions the selection action; it never dismisses it.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const syncScroll = () => {
      setScrollPosition((current) =>
        current.left === scroller.scrollLeft && current.top === scroller.scrollTop
          ? current
          : { left: scroller.scrollLeft, top: scroller.scrollTop },
      );
    };
    syncScroll();
    scroller.addEventListener('scroll', syncScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', syncScroll);
  }, [scrollerRef]);

  // Re-snapshot the live selection whenever it changes outside a drag. While a
  // pointer drag is in flight the action stays hidden; it appears once the drag
  // settles, when the selection sentinel has finished its work.
  useEffect(() => {
    if (!docId) return;
    const content = contentRef.current;
    const scroller = scrollerRef.current;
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
        target.closest('[data-selection-action-surface]')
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
  }, [docId, contentRef, scrollerRef]);

  const placement = useMemo(() => {
    if (!selection) return null;
    return resolveSelectionActionPlacement({
      endRect: selection.endRect,
      viewport,
      scroll: scrollPosition,
      action: actionSize,
    });
  }, [selection, viewport, scrollPosition, actionSize]);

  const measureAction = useCallback(
    (size: { width: number; height: number }) => {
      setActionSize((current) =>
        current.width === size.width && current.height === size.height
          ? current
          : size,
      );
    },
    [],
  );

  const anchor = useCallback((): WindowAnchor | null => {
    const paneRect = paneRef.current?.getBoundingClientRect() ?? null;
    if (!placement || !paneRect) return null;
    // The action is positioned inside the reader pane; the window lives in
    // viewport coordinates, so translate the action's on-screen position.
    return {
      left: paneRect.left + placement.left,
      top: paneRect.top + placement.top,
      width: actionSize.width,
      height: actionSize.height,
    };
  }, [actionSize, paneRef, placement]);

  return { selection, placement, actionSize, measureAction, clear, anchor };
}
