/**
 * The reader-adjustable content size of the floating translation window.
 *
 * The translated passage takes the chosen size; the rest of the reader-facing
 * prose scales by the ratios those sizes have always had (original text 12/13,
 * stopped notice 11.5/13, error message 12.5/13, streaming caret 14/13), so the
 * window never mixes unrelated sizes. Window chrome is deliberately not covered
 * here. This module is DOM-free: the window renders these numbers and the
 * real-engine harness asserts what the browser actually computed.
 */

/** The sizes a reader steps through, in px. */
export const TRANSLATION_FONT_SIZES = [11, 13, 15, 17, 19, 21] as const;

export type TranslationFontSize = (typeof TRANSLATION_FONT_SIZES)[number];

/** The translation text's historical size, kept as the default. */
export const DEFAULT_TRANSLATION_FONT_SIZE: TranslationFontSize = 13;

export const MIN_TRANSLATION_FONT_SIZE: TranslationFontSize =
  TRANSLATION_FONT_SIZES[0];
export const MAX_TRANSLATION_FONT_SIZE: TranslationFontSize =
  TRANSLATION_FONT_SIZES[TRANSLATION_FONT_SIZES.length - 1] ??
  DEFAULT_TRANSLATION_FONT_SIZE;

/** Every reader-facing content size the window renders, in px. */
export interface TranslationContentSizes {
  translation: number;
  original: number;
  stoppedNotice: number;
  errorMessage: number;
  /** The requesting/streaming status line inside the content area. */
  statusText: number;
  caretHeight: number;
}

function sizeAt(index: number): TranslationFontSize {
  return TRANSLATION_FONT_SIZES[index] ?? DEFAULT_TRANSLATION_FONT_SIZE;
}

/**
 * The allowed size nearest to a stored value. Anything that is not a finite
 * number falls back to the default, so old or corrupt preferences never break
 * the window. Halfway values round up (12 → 13).
 */
export function normalizeTranslationFontSize(value: unknown): TranslationFontSize {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TRANSLATION_FONT_SIZE;
  }
  const step = TRANSLATION_FONT_SIZES[1] - TRANSLATION_FONT_SIZES[0];
  const index = Math.round((value - MIN_TRANSLATION_FONT_SIZE) / step);
  return sizeAt(Math.min(Math.max(index, 0), TRANSLATION_FONT_SIZES.length - 1));
}

/** One size smaller or larger, clamped at the ends. */
export function stepTranslationFontSize(
  current: number,
  direction: 'smaller' | 'larger',
): TranslationFontSize {
  const index = TRANSLATION_FONT_SIZES.indexOf(
    normalizeTranslationFontSize(current),
  );
  return sizeAt(
    Math.min(
      Math.max(index + (direction === 'larger' ? 1 : -1), 0),
      TRANSLATION_FONT_SIZES.length - 1,
    ),
  );
}

/**
 * The content sizes for a chosen translation size. Ratios are applied to the
 * normalized size so an off-grid value can never render unexpected typography.
 */
export function translationContentSizes(size: number): TranslationContentSizes {
  const translation = normalizeTranslationFontSize(size);
  return {
    translation,
    original: (translation * 12) / 13,
    stoppedNotice: (translation * 11.5) / 13,
    errorMessage: (translation * 12.5) / 13,
    statusText: (translation * 12.5) / 13,
    caretHeight: (translation * 14) / 13,
  };
}
