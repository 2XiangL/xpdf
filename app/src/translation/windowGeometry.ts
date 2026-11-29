/**
 * Viewport geometry for the floating translation window.
 *
 * The window lives in viewport coordinates: scroll, zoom and document layout
 * never move it. This module is the pure decision behind where a window opens,
 * how a drag or resize is clamped and how a pinned stage defaults. The browser
 * mechanics (pointer capture, measuring the rendered window) stay in
 * `TranslationWindow`; no DOM access here.
 */

export interface WindowSize {
  width: number;
  height: number;
}

/** A rectangle in viewport coordinates. */
export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle a window can be anchored to, in viewport coordinates. */
export interface WindowAnchor {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Space kept between the window and the app-window edges. */
export const WINDOW_MARGIN = 8;

/** Gap between the selection action and a window that opens next to it. */
export const WINDOW_GAP = 8;

/** Minimum sizes keep the header and the footer usable. */
export const MIN_WINDOW_WIDTH = 280;
export const MIN_WINDOW_HEIGHT = 140;

/** Compact default for a transient window. */
export const TRANSIENT_WINDOW_WIDTH = 360;
export const TRANSIENT_WINDOW_HEIGHT = 220;

/** Compact panel default for the pinned stage, docked to the right edge. */
export const PINNED_WINDOW_WIDTH = 380;
export const PINNED_WINDOW_HEIGHT = 320;
export const PINNED_WINDOW_TOP = 96;
export const PINNED_WINDOW_INSET = 16;

/** A transient window's content may grow to roughly half the app window. */
export const TRANSIENT_WINDOW_MAX_HEIGHT_RATIO = 0.5;

/**
 * The tallest an auto-sized transient window may grow. Content grows the
 * window, but never past the app window's bottom margin, so the footer and the
 * resize handle stay on screen even when the window sits low in the viewport.
 */
export function autoWindowMaxHeight(
  rect: Pick<WindowRect, 'y'>,
  viewport: WindowSize,
): number {
  const available = Math.max(0, viewport.height - rect.y - WINDOW_MARGIN);
  const preferred = Math.round(
    viewport.height * TRANSIENT_WINDOW_MAX_HEIGHT_RATIO,
  );
  return Math.min(preferred, available);
}

/** Clamps a number into an inclusive range. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function fitSize(
  preferred: number,
  minimum: number,
  viewportSize: number,
): number {
  const available = Math.max(1, viewportSize - WINDOW_MARGIN * 2);
  return Math.min(Math.max(preferred, minimum), available);
}

/**
 * Clamps a window into the app window. The size is capped to the available
 * space first, then the position is clamped so no edge leaves the viewport.
 */
export function clampWindowRect(
  rect: WindowRect,
  viewport: WindowSize,
): WindowRect {
  const width = fitSize(rect.width, MIN_WINDOW_WIDTH, viewport.width);
  const height = fitSize(rect.height, MIN_WINDOW_HEIGHT, viewport.height);
  const maxX = Math.max(WINDOW_MARGIN, viewport.width - width - WINDOW_MARGIN);
  const maxY = Math.max(WINDOW_MARGIN, viewport.height - height - WINDOW_MARGIN);
  return {
    x: clamp(rect.x, WINDOW_MARGIN, maxX),
    y: clamp(rect.y, WINDOW_MARGIN, maxY),
    width,
    height,
  };
}

/**
 * Where a new transient window opens: right-aligned below the Translate action
 * that started the translation, flipped above when there is no room below and
 * clamped inside the app window. Without an action it opens top-right.
 */
export function resolveTransientWindowRect(
  anchor: WindowAnchor | null,
  viewport: WindowSize,
): WindowRect {
  const width = fitSize(
    TRANSIENT_WINDOW_WIDTH,
    MIN_WINDOW_WIDTH,
    viewport.width,
  );
  const height = fitSize(
    TRANSIENT_WINDOW_HEIGHT,
    MIN_WINDOW_HEIGHT,
    Math.min(
      viewport.height,
      Math.round(viewport.height * TRANSIENT_WINDOW_MAX_HEIGHT_RATIO),
    ),
  );
  if (!anchor) return rightPanelRect(viewport, width, height);
  const below = anchor.top + anchor.height + WINDOW_GAP;
  const above = anchor.top - WINDOW_GAP - height;
  const y = below + height <= viewport.height - WINDOW_MARGIN ? below : above;
  return clampWindowRect(
    {
      x: anchor.left + anchor.width - width,
      y,
      width,
      height,
    },
    viewport,
  );
}

/** A compact panel docked to the right edge of the app window. */
function rightPanelRect(
  viewport: WindowSize,
  width: number,
  height: number,
): WindowRect {
  return clampWindowRect(
    {
      x: viewport.width - width - PINNED_WINDOW_INSET,
      y: PINNED_WINDOW_TOP,
      width,
      height,
    },
    viewport,
  );
}

/** The compact right-side panel the pinned stage uses before it is moved. */
export function defaultPinnedWindowRect(viewport: WindowSize): WindowRect {
  const width = fitSize(PINNED_WINDOW_WIDTH, MIN_WINDOW_WIDTH, viewport.width);
  const height = fitSize(
    PINNED_WINDOW_HEIGHT,
    MIN_WINDOW_HEIGHT,
    viewport.height,
  );
  return rightPanelRect(viewport, width, height);
}
