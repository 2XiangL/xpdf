// Unit seam for the floating window's geometry decisions that are too small
// for the real-engine harness to isolate: the auto-height cap keeps content
// growth from pushing the footer or the resize handle off-screen.
import { describe, expect, it } from 'vitest';
import {
  WINDOW_MARGIN,
  autoWindowMaxHeight,
  TRANSIENT_WINDOW_MAX_HEIGHT_RATIO,
} from '@/translation/windowGeometry';

const VIEWPORT = { width: 1280, height: 1000 };
const RECT = { x: 600, y: 0, width: 360, height: 220 };

describe('autoWindowMaxHeight', () => {
  it('caps the auto height by the space below the window top edge', () => {
    // A window moved close to the bottom may only grow to the bottom margin.
    expect(autoWindowMaxHeight({ ...RECT, y: 672 }, VIEWPORT)).toBe(
      VIEWPORT.height - 672 - WINDOW_MARGIN,
    );
  });

  it('uses the compact ratio while there is room for it', () => {
    expect(autoWindowMaxHeight({ ...RECT, y: 100 }, VIEWPORT)).toBe(
      Math.round(VIEWPORT.height * TRANSIENT_WINDOW_MAX_HEIGHT_RATIO),
    );
  });

  it('never produces a negative height', () => {
    expect(autoWindowMaxHeight({ ...RECT, y: 1100 }, VIEWPORT)).toBe(0);
  });
});
