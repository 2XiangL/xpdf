// Unit seam for the floating window's geometry decisions that are too small
// for the real-engine harness to isolate: the auto-height cap keeps content
// growth from pushing the footer or the resize handle off-screen.
import { describe, expect, it } from 'vitest';
import { autoWindowMaxHeight } from '@/translation/windowGeometry';

const VIEWPORT = { width: 1280, height: 1000 };
const RECT = { x: 600, y: 0, width: 360, height: 220 };

describe('autoWindowMaxHeight', () => {
  it('caps the auto height by the space below the window top edge', () => {
    // A window moved close to the bottom may only grow to the bottom margin.
    // Worked example: the 1000 px viewport, a 672 px top edge and an 8 px margin.
    expect(autoWindowMaxHeight({ ...RECT, y: 672 }, VIEWPORT)).toBe(320);
  });

  it('uses the compact ratio while there is room for it', () => {
    // Worked example: half of the 1000 px viewport.
    expect(autoWindowMaxHeight({ ...RECT, y: 100 }, VIEWPORT)).toBe(500);
  });

  it('never produces a negative height', () => {
    expect(autoWindowMaxHeight({ ...RECT, y: 1100 }, VIEWPORT)).toBe(0);
  });
});
