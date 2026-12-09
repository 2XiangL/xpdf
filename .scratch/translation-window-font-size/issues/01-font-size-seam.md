# 01: Font-size seam and persisted preference

**What to build:** A DOM-free `src/translation/fontSize.ts` module that owns the six allowed content sizes (11/13/15/17/19/21 px), the default 13 px, normalization of a stored value, one-step movement clamped at the ends, and the proportional ratios for the secondary content text (original 12/13, stopped notice 11.5/13, error message 12.5/13, caret height 14/13). Add `translationFontSize` to the settings `Preferences` with a persisting `setTranslationFontSize`, normalized on hydrate; keep the storage version at 1 and treat a missing value as the default.

**Blocked by:** none

**Status:** done

- [x] `fontSize.ts` exposes the allowed sizes, default, `normalizeTranslationFontSize`, `stepTranslationFontSize` and the proportional content ratios, with no DOM or React dependency.
- [x] `Preferences.translationFontSize` persists through the existing settings `StoredValue` path and normalizes an absent, non-numeric or off-grid stored value to a valid size; storage version stays 1 and existing stored preferences hydrate without loss.
- [x] `tests/translation-font-size.test.ts` covers stepping up/down through all six sizes, clamping at 11 and 21, normalization of absent/invalid/off-grid values, and the proportional sizes at the default and at the maximum.
- [x] `pnpm test` stays green and `pnpm build` (typecheck included) is clean.
