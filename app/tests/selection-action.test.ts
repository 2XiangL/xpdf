// Unit seam for the selection action's placement resolver. The resolver is the
// pure decision behind "where does the Translate action sit": just below the
// last selected line's bottom-right, flipped above when the reader viewport has
// no room, and clamped inside the viewport when the selection end is at or
// beyond an edge. The pointer/scroll mechanics that only exist in a browser are
// covered by `tools/selection-check.mjs` in a real engine.
import { describe, expect, it } from 'vitest';
import {
  SELECTION_ACTION_GAP,
  resolveSelectionActionPlacement,
  selectionEndRect,
  type SelectionRect,
} from '@/reader/selectionPlacement';

const VIEWPORT = { width: 900, height: 700 };
const ACTION = { width: 100, height: 32 };
const NO_SCROLL = { left: 0, top: 0 };

/** A selection line rectangle: 16 px tall by default, in reader scroll coordinates. */
function line(top: number, left: number, right: number, height = 16): SelectionRect {
  return { left, top, right, bottom: top + height };
}

function place(endRect: SelectionRect | null, scroll = NO_SCROLL) {
  return resolveSelectionActionPlacement({
    endRect,
    viewport: VIEWPORT,
    scroll,
    action: ACTION,
  });
}

describe('resolveSelectionActionPlacement', () => {
  it('places the action just below the end line, right-aligned to its end', () => {
    expect(place(line(200, 300, 420))).toEqual({
      left: 320,
      top: 216 + SELECTION_ACTION_GAP,
      side: 'below',
    });
  });

  it('flips above the end line when the space below it is too small for the action', () => {
    // The end line's bottom is 676, only 24 px from the viewport bottom: less
    // than the action height (32) plus the gap (8) and margin (8).
    expect(place(line(660, 300, 420))).toEqual({
      left: 320,
      top: 660 - SELECTION_ACTION_GAP - ACTION.height,
      side: 'above',
    });
  });

  it('clamps the action inside the viewport horizontally', () => {
    expect(place(line(200, 500, 960))?.left).toBe(VIEWPORT.width - ACTION.width - 8);
    expect(place(line(200, 20, 50))?.left).toBe(8);
  });

  it('follows the selection end as the reader scrolls', () => {
    const end = line(500, 300, 420);
    expect(place(end, { left: 0, top: 400 })).toEqual({
      left: 320,
      top: 500 - 400 + 16 + SELECTION_ACTION_GAP,
      side: 'below',
    });
  });

  it('clamps to the nearest viewport edge when the selection end is off-screen', () => {
    // End scrolled above the viewport: the action sticks to the top edge.
    expect(place(line(-300, 300, 420))?.top).toBe(8);
    // End scrolled below the viewport: the action sticks to the bottom edge.
    expect(place(line(900, 300, 420))?.top).toBe(VIEWPORT.height - ACTION.height - 8);
    // End dragged past the right edge: already clamped horizontally by the
    // horizontal-clamp case; keep it visible here too.
    expect(place(line(-300, 300, 1200))).not.toBeNull();
  });

  it('uses the last line of a multi-line selection, not the first', () => {
    const rects = [line(200, 100, 500), line(220, 100, 540), line(240, 100, 300)];
    const end = selectionEndRect(rects);
    expect(end).toEqual(rects[2]);
    expect(place(end)).toEqual({ left: 200, top: 256 + SELECTION_ACTION_GAP, side: 'below' });
  });

  it('ignores collapsed fragments at the end of a selection', () => {
    const rects = [line(200, 100, 500), { left: 300, top: 240, right: 300, bottom: 256 }];
    expect(selectionEndRect(rects)).toEqual(rects[0]);
  });

  it('produces no action without an end rect', () => {
    expect(selectionEndRect([])).toBeNull();
    expect(place(null)).toBeNull();
  });

  it('keeps the action on-screen even in a viewport smaller than the action', () => {
    expect(
      resolveSelectionActionPlacement({
        endRect: line(200, 300, 420),
        viewport: { width: 80, height: 20 },
        scroll: NO_SCROLL,
        action: ACTION,
      }),
    ).toEqual({ left: 8, top: 8, side: 'above' });
  });
});
