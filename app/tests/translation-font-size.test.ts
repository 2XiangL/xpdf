// Unit seam for the translation window's content-size decision. The rendered
// result (computed font sizes, reflow, persistence) is proven by the real
// engine in `tools/translation-window-check.mjs`; what belongs here is the
// choice itself: allowed sizes, normalization, stepping and the ratios the
// secondary content text scales by.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSLATION_FONT_SIZE,
  MAX_TRANSLATION_FONT_SIZE,
  MIN_TRANSLATION_FONT_SIZE,
  TRANSLATION_FONT_SIZES,
  normalizeTranslationFontSize,
  stepTranslationFontSize,
  translationContentSizes,
} from '@/translation/fontSize';

describe('translation font size seam', () => {
  it('offers six fixed sizes with 13 px as the default and 11/21 at the ends', () => {
    expect(TRANSLATION_FONT_SIZES).toEqual([11, 13, 15, 17, 19, 21]);
    expect(DEFAULT_TRANSLATION_FONT_SIZE).toBe(13);
    expect(MIN_TRANSLATION_FONT_SIZE).toBe(11);
    expect(MAX_TRANSLATION_FONT_SIZE).toBe(21);
  });

  describe('normalizeTranslationFontSize', () => {
    it('keeps every allowed size untouched', () => {
      for (const size of TRANSLATION_FONT_SIZES) {
        expect(normalizeTranslationFontSize(size)).toBe(size);
      }
    });

    it('falls back to the default for anything that is not a finite number', () => {
      expect(normalizeTranslationFontSize(undefined)).toBe(13);
      expect(normalizeTranslationFontSize(null)).toBe(13);
      expect(normalizeTranslationFontSize('15')).toBe(13);
      expect(normalizeTranslationFontSize(Number.NaN)).toBe(13);
      expect(normalizeTranslationFontSize(Number.POSITIVE_INFINITY)).toBe(13);
    });

    it('snaps an off-grid stored value to the nearest allowed size', () => {
      // Halfway values round up: 12 lies between 11 and 13.
      expect(normalizeTranslationFontSize(12)).toBe(13);
      expect(normalizeTranslationFontSize(14)).toBe(15);
      expect(normalizeTranslationFontSize(16.2)).toBe(17);
    });

    it('clamps values below the minimum and above the maximum', () => {
      expect(normalizeTranslationFontSize(8)).toBe(11);
      expect(normalizeTranslationFontSize(0)).toBe(11);
      expect(normalizeTranslationFontSize(100)).toBe(21);
    });
  });

  describe('stepTranslationFontSize', () => {
    it('walks the whole range one size at a time', () => {
      const walked: number[] = [MIN_TRANSLATION_FONT_SIZE];
      let current: number = MIN_TRANSLATION_FONT_SIZE;
      while (current < MAX_TRANSLATION_FONT_SIZE) {
        current = stepTranslationFontSize(current, 'larger');
        walked.push(current);
      }
      expect(walked).toEqual([11, 13, 15, 17, 19, 21]);
    });

    it('clamps at the smallest and largest size', () => {
      expect(stepTranslationFontSize(11, 'smaller')).toBe(11);
      expect(stepTranslationFontSize(21, 'larger')).toBe(21);
    });

    it('normalizes the current size before stepping', () => {
      expect(stepTranslationFontSize(12, 'larger')).toBe(15);
      expect(stepTranslationFontSize(20.4, 'smaller')).toBe(19);
    });
  });

  describe('translationContentSizes', () => {
    it('renders the historical sizes at the default', () => {
      expect(translationContentSizes(13)).toEqual({
        translation: 13,
        original: 12,
        stoppedNotice: 11.5,
        errorMessage: 12.5,
        statusText: 12.5,
        caretHeight: 14,
      });
    });

    it('scales every secondary content size proportionally at the maximum', () => {
      expect(translationContentSizes(21)).toEqual({
        translation: 21,
        original: (21 * 12) / 13,
        stoppedNotice: (21 * 11.5) / 13,
        errorMessage: (21 * 12.5) / 13,
        statusText: (21 * 12.5) / 13,
        caretHeight: (21 * 14) / 13,
      });
    });

    it('normalizes an off-grid size before deriving the content sizes', () => {
      expect(translationContentSizes(16)).toEqual(translationContentSizes(17));
    });
  });
});
