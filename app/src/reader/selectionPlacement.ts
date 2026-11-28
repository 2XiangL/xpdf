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
 * No DOM access here: the browser mechanics live in `ReaderView` and are
 * exercised by `tools/selection-check.mjs`.
 */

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

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * The rect of the last selected line: the range's client rects arrive in
 * document order, so the final drawable one is the line the selection ends on.
 * Collapsed fragments (a caret at the start of the next line) are skipped.
 */
export function selectionEndRect(
  rects: readonly SelectionRect[],
): SelectionRect | null {
  for (let index = rects.length - 1; index >= 0; index -= 1) {
    const rect = rects[index];
    if (rect && isDrawable(rect)) return rect;
  }
  return null;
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
  const side: SelectionActionPlacement['side'] =
    roomBelow >= SELECTION_ACTION_GAP + action.height + SELECTION_ACTION_MARGIN
      ? 'below'
      : 'above';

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
