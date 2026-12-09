# Spec — Translation window font size

**Status:** Implemented (2026-12-09) — unit suite, typecheck/build, real-engine window harness and review capture recorded.
**Date:** 2026-12-09
**Working title:** XPDF
**Extends:** spec 0002 (selection action and floating translation window) — adds a reader-adjustable text size for the window's content.
**Provenance:** Settled in a three-round design interview (grilling) on 2026-12-09. Every recommended answer was accepted; there are no open product questions outstanding.

---

## Problem Statement

The floating translation window renders its content at fixed sizes: the translated passage at 13 px, the original text at 12 px, notices at 11.5–12.5 px. Those values are right for the default reading experience but not for every reader or display. A reader who finds the translation too small on a large monitor cannot enlarge it without changing the PDF zoom, which scales the document rather than the window; a reader keeping the pinned stage next to the text who wants more translation visible at once cannot shrink it. A translated passage is long-form reading text, so the surface should let the reader pick a comfortable size without touching the document or anything else in the app.

## Solution

Add one reader-adjustable font size for the floating translation window's content.

- **Control.** The window footer gains an `A−` / `A+` pair after the existing content actions. Each press moves one step through six sizes, and the pair disables at the smallest and largest. Localized tooltips and accessible labels state the current size.
- **What scales.** The translated passage takes the chosen size exactly. The requesting/streaming status line, the show-original text, the stopped notice, the error message and the streaming caret scale proportionally from their current ratios. Window chrome — the header title, language badge, provider line, footer actions and the monospace error details — keeps its fixed sizes, so the window stays compact and the header cannot overflow.
- **Persistence.** The choice is an app preference, persisted like the UI language and shared by transient and pinned windows, every translation and app restarts. A stored value that is missing or invalid normalizes to the default. Nothing about a translation, its geometry or pin mode becomes persistent.
- **Geometry unchanged.** Changing the size never moves or resizes the window by itself: an auto-sized transient window reflows and re-clamps under the existing auto-height rules; a manually sized or pinned window keeps its rectangle and scrolls. If the reader is following the newest streamed text, the bottom stays pinned; otherwise the scroll position is untouched.

## User Stories

1. As a reader, I want to enlarge the translation window's text when the default size is hard to read, so that I can read long passages comfortably.
2. As a reader, I want to shrink it when I keep the pinned stage open next to the document, so that more translation fits in the same window.
3. As a reader, I want the original-text block, notices and error messages to scale with the translation, so that the window does not mix reading sizes.
4. As a reader, I want the window controls, labels and header to stay put, so that a larger text size never breaks the window's chrome.
5. As a reader, I want the size to be there for the next translation and the next app launch, so that I set it once instead of after every translation.
6. As a reader, I want the size to apply equally to transient and pinned windows, so that pinning does not silently reset my choice.
7. As a reader, I want the change to take effect without stopping the stream, so that adjusting mid-translation costs nothing.
8. As a reader, I want the window to stay where it is when the text reflows, so that changing size never loses my window.
9. As a reader, I want the buttons disabled at the smallest and largest size, so that I can tell when I have reached the limit.
10. As a reader, I want the new labels in Simplified Chinese and English, so that the feature follows my UI language.
11. As a maintainer, I want the sizing decision in a DOM-free module with unit tests and its rendered behaviour proven in a real engine, so that this stays a small, provable addition.

## Implementation Decisions

### Font-size module

- `src/translation/fontSize.ts` is the DOM-free decision: the six allowed sizes 11 / 13 / 15 / 17 / 19 / 21 px, the default 13 px, `normalizeTranslationFontSize` (non-finite → default; finite → nearest allowed size), `stepTranslationFontSize` (a one-step move clamped at the ends), and the proportional ratios for the content text (original 12/13, stopped notice 11.5/13, error message and status line 12.5/13, caret height 14/13).
- The window derives its content sizes through the module, so the content components carry no size numbers of their own; the fixed window chrome keeps its existing sizes.

### Preference

- `Preferences.translationFontSize` joins `uiLanguage`, `targetLanguage` and `contextMode` in `src/settings/store.ts`, persisted in the existing versioned `StoredValue` and normalized on hydrate. The storage version stays 1: the field is additive and a missing value normalizes to the default, whereas a version bump would discard existing profiles. `setTranslationFontSize` persists like its siblings.
- No Settings screen row is added; the control lives in the window, where the reader can see its effect.

### Window

- The footer gains two compact buttons after the existing actions and the spacer: `A−` (smaller) and `A+` (larger). They are present in every status while the window is open, disabled at the bounds, and update the preference through the settings store; size changes apply immediately, including mid-stream.
- The content takes the chosen size and scales its prose as described in the solution; the header, footer and monospace details stay at fixed sizes.
- The auto-sized transient's reflow runs through the existing geometry rules; no new geometry decision is introduced.

### Localization

- New zh-CN and en strings for both buttons, including the current size in the tooltip and accessible label (for example `减小字号 · 当前 15 px`).

### Implementation order

- (1) font-size module, preference and unit test; (2) window controls, scaled content and i18n; (3) real-engine scenario, capture inventory and evidence records. Each ticket is independently reviewable.

## Testing Decisions

- **Unit seam (`tests/translation-font-size.test.ts`).** The pure module: stepping up and down through the six sizes, clamping at 11 and 21, normalizing absent/invalid/off-grid stored values, and deriving the proportional content sizes at the default and at the maximum.
- **Real-engine evidence (`pnpm check:window`, extended).** A `font-size-adjust` scenario on both sample documents: pressing `A+` steps the rendered translation text's computed size 13 → 15 → 17 px while the window stays clamped inside the app window; the pair disables at 21 (and at 11 after stepping down); the chosen size survives a second translation and a page reload (persistence proof); a screenshot records the maximum-size state.
- **Review capture (`pnpm capture:ui`, extended).** One screenshot at the maximum size joins the inventory.
- **Not unit-tested:** component layout, button wiring and CSS scaling — deliberately covered by the real-engine harness and the review capture, following the project's UI testing division.
- **Acceptance evidence before merge:** `pnpm test` green (the new seam test plus the existing suite), `pnpm build` clean, `pnpm check:window` green on both sample documents, the `pnpm capture:ui` inventory updated, and the README/spec/tracker records written from the actual runs. No Electron desktop run is required because no platform seam is touched.

**Acceptance status recorded (2026-12-09).** The unit suite (112 tests in 11 files, 11 of them the new font-size seam), typecheck and production build are green. `pnpm check:window` passed 34/34 checks on both sample documents (17 per sample); the new `font-size-adjust` scenario recorded the rendered translation text stepping 13 → 15 → 17 px, the controls disabled at 11 and 21 px, the window inside the app window at the maximum size, and the chosen 17 px surviving a second translation and a page reload. The shared mock-profile seed now writes preferences only when they are absent, so the reload proves the app hydrated the stored size rather than being re-seeded. `pnpm capture:ui` wrote the 21-screenshot inventory including `08b-translation-font-size-max.png`. The real-engine tools ran with the host process sandbox disabled because Chromium's multi-process IPC is blocked under it otherwise; `app/README.md` records the environment note and the run results. A pre-merge review pass strengthened the reload proof (the scenario marks the old document before navigating so the assertion cannot pass against it) and brought the requesting/streaming status line into the scaling set; all gates were re-run on the final code with the results above.

## Out of Scope

- PDF text rendering, reader zoom or the text layer; app-wide UI typography or density.
- Font family, line height, weight, colour or theme.
- A separate size for the original text; the original scales with the translation.
- Per-translation, per-mode or per-language sizes; more than one stored size.
- Keyboard chords (`Ctrl+=` / `Ctrl+-`), `Ctrl+wheel`, pinch or any shortcut beyond focusing the buttons.
- A visible size readout, a reset-to-default control or a Settings screen row.
- Persisting translation content, pin mode or window geometry (unchanged).
- Prompt, provider, protocol, model or translation-output changes; telemetry.
- Mobile, touch or narrow-window layouts; an accessibility pass beyond labelled, reachable buttons.

## Further Notes

**Why a preference rather than session state.** Spec 0002 makes the translation session the source of truth for translation lifecycle and keeps mode and geometry session-only because they describe a particular reading session. The content size is a display preference, like the UI language: it belongs to the reader, not to the translation, and must survive dismissing the window. It therefore lives in the settings store, and spec 0002's session-only rule is unchanged for what it covers.

**Why six fixed steps.** Integer sizes are predictable to render and to assert, and six steps give ±6 px around the default without an arbitrary slider. The current sizes remain the default, so the feature changes nothing until the reader uses it.

**Why the chrome does not scale.** The header carries a title, a language badge, a provider line and two window controls in a narrow strip; the footer carries up to five actions. Scaling them risks overflow for no reading benefit — the prose is what the reader is reading.

**Known risks.** The persisted preference is the first translation-related value that survives a restart; spec 0002's out-of-scope bullet on persistence stays true for translations, pin mode and geometry, and this spec records the distinction. The real-engine assertion depends on computed styles, so it asserts the translated text's computed `font-size` rather than internal markup.
