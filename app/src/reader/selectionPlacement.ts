/**
 * Where the Translate action sits for the live PDF text selection.
 *
 * The action belongs at the selection's *end* — the line the reader finished
 * dragging on — not above its first line. This module is the pure decision: it
 * takes the selection end rect in reader scroll coordinates, the reader viewport
 * and its current scroll offset, and returns the action's viewport position.
 * Placement puts the action 8 px below the end line's bottom-right, flips it
 * above when there is no room below, and clamps it on both axes so an end that
 * scrolls out of view leaves the action findable at the nearest viewport edge.
 *
 * No DOM access here: the browser mechanics live in `useSelectionAction` and
 * are exercised by `tools/selection-check.mjs`.
 */
import { clamp } from '@/translation/windowGeometry';

/** Vertical gap between the end line and the action, in CSS pixels. */
export const SELECTION_ACTION_GAP = 8;

/** Minimum distance between the action and the reader viewport edges. */
export const SELECTION_ACTION_MARGIN = 8;

/** A rectangle in reader scroll coordinates (unaffected by the scroll offset). */
export interface SelectionRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SelectionActionInput {
  /** The selection's last line rect, or null when nothing is selected. */
  endRect: SelectionRect | null;
  /** The visible reader viewport, excluding scrollbars. */
  viewport: { width: number; height: number };
  /** How far the reader is scrolled inside that viewport. */
  scroll: { left: number; top: number };
  /** The rendered size of the action itself. */
  action: { width: number; height: number };
}

/** The caret position at the range's focus, in viewport coordinates. */
export interface SelectionFocus {
  left: number;
  top: number;
}

export interface SelectionActionPlacement {
  /** Viewport-relative position of the action's top-left corner. */
  left: number;
  top: number;
  /** Which side of the end line the action ended up on. */
  side: 'below' | 'above';
}

function isDrawable(rect: SelectionRect): boolean {
  return rect.right - rect.left > 1 && rect.bottom - rect.top > 1;
}

/**
 * The rect of the range's focus line — the line the reader finished dragging
 * on. The client rects arrive in document order, which is the anchor order, so
 * a backward drag would point at the wrong end if the last rect were used. The
 * focus position picks the line; without one (a range that reports no caret)
 * the final drawable rect is the fallback.
 */
export function selectionEndRect(
  rects: readonly SelectionRect[],
  focus: SelectionFocus | null,
): SelectionRect | null {
  const drawable = rects.filter(isDrawable);
  const fallback = drawable[drawable.length - 1] ?? null;
  if (!focus) return fallback;
  const containing = drawable.find(
    (rect) =>
      focus.top >= rect.top - 1 &&
      focus.top <= rect.bottom + 1 &&
      focus.left >= rect.left - 1 &&
      focus.left <= rect.right + 1,
  );
  if (containing) return containing;
  // A caret between lines: the nearest line is the one it belongs to.
  let nearest: SelectionRect | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const rect of drawable) {
    const distance = Math.abs((rect.top + rect.bottom) / 2 - focus.top);
    if (distance < nearestDistance) {
      nearest = rect;
      nearestDistance = distance;
    }
  }
  return nearest ?? fallback;
}

export function resolveSelectionActionPlacement(
  input: SelectionActionInput,
): SelectionActionPlacement | null {
  const { endRect, viewport, scroll, action } = input;
  if (!endRect || !isDrawable(endRect)) return null;
  if (viewport.width <= 0 || viewport.height <= 0) return null;

  const endTop = endRect.top - scroll.top;
  const endBottom = endRect.bottom - scroll.top;
  const endRight = endRect.right - scroll.left;

  const roomBelow = viewport.height - endBottom;
  // Flip above only when the action plus the viewport margin cannot fit below;
  // the clamp absorbs the squeezed gap in the narrow band.
  const side: SelectionActionPlacement['side'] =
    roomBelow >= action.height + SELECTION_ACTION_MARGIN ? 'below' : 'above';

  const preferredTop =
    side === 'below'
      ? endBottom + SELECTION_ACTION_GAP
      : endTop - SELECTION_ACTION_GAP - action.height;
  const preferredLeft = endRight - action.width;

  const maxLeft = Math.max(
    SELECTION_ACTION_MARGIN,
    viewport.width - action.width - SELECTION_ACTION_MARGIN,
  );
  const maxTop = Math.max(
    SELECTION_ACTION_MARGIN,
    viewport.height - action.height - SELECTION_ACTION_MARGIN,
  );

  return {
    left: clamp(preferredLeft, SELECTION_ACTION_MARGIN, maxLeft),
    top: clamp(preferredTop, SELECTION_ACTION_MARGIN, maxTop),
    side,
  };
}
