# Feature: Translation window font size

**Spec:** `docs/specs/0003-translation-window-font-size.md`
**Tracker mode:** local files (no project tracker configured yet)
**Status:** done — unit suite, typecheck/build, real-engine window harness and review capture recorded (2026-12-09).

This iteration adds one reader-adjustable content size to the floating translation window: an `A−`/`A+` pair in the window footer over six fixed sizes (11–21 px, default 13 px), persisted as an app preference in the settings store. The translated text takes the chosen size; the original text, stopped notice, error message and caret scale proportionally; the header, footer and monospace error details stay fixed. Window geometry, translation lifecycle and the platform seam are unchanged.

Tickets are dependency-ordered:

| # | Title | Blocked by | Status |
|---|---|---|---|
| 01 | Font-size seam and persisted preference | none | done |
| 02 | Footer controls, scaled content, i18n and evidence | 01 | done |

## Merge log

- 2026-12-09 — implementation on `dsh-7c2df396-81a0`: `src/translation/fontSize.ts` seam plus `tests/translation-font-size.test.ts` (11 tests), `Preferences.translationFontSize` with hydrate normalization and a persisting setter, footer `A−`/`A+` controls with localized tooltips, proportional content typography, the `font-size-adjust` CDP scenario, an idempotent mock-profile seed so a reload proves hydration, and the `08b` review capture. Verified here on 2026-12-09: 112 unit tests in 11 files, typecheck and production build clean; `pnpm check:window` 34/34 on both samples (17 per sample); `pnpm capture:ui` wrote the 21-screenshot inventory. Re-ran `pnpm check:selection` 32/32 and `pnpm check:streaming` 7/7 after the shared seed-helper change, and added the font-size seam row to the AGENTS.md gate table. The real-engine tools ran with the host process sandbox disabled because Chromium's multi-process IPC is denied under it otherwise.
- 2026-12-09 — pre-merge review pass (an independent reviewer plus a second read of the diff against spec 0003 and AGENTS.md): no blockers, two should-fix items found and fixed test-first. The reload-persistence check could pass against the pre-reload document because `Page.navigate` dropped load failures: `Cdp.navigate` now throws on `errorText`, and the scenario stamps the old document and requires a new one before asserting the hydrated size. The requesting/streaming status line stayed at a fixed 12.5 px: `translationContentSizes` gained the status-line ratio (12.5/13), covered by the unit seam (the new assertions failed before the fix and pass after). Nits fixed: the capture starts from a fresh profile and normalizes the size for external profiles, the persisted-size screenshot is named for what it shows and taken unconditionally, and the footer button classes are shared. Re-verified on the final code: 112 unit tests in 11 files, typecheck and production build clean, `pnpm check:window` 34/34 on both samples, `pnpm capture:ui` wrote the 21-screenshot inventory.
