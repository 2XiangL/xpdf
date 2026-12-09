# 02: Footer controls, scaled content, i18n and evidence

**What to build:** The visible feature. The translation window footer gains an `A−` / `A+` pair after the existing actions: present in every status while the window is open, disabled at 11 px and 21 px, with localized tooltips and accessible labels that state the current size. The translated passage renders at the chosen size; the show-original text, stopped notice (both the in-body notice and the no-text stopped state), error message and streaming caret scale proportionally; the header, footer and monospace error details keep their fixed sizes. Changes apply immediately, including mid-stream, and never move or resize the window by themselves — the auto-sized transient reflows and re-clamps through the existing auto-height rules, a manually sized or pinned window keeps its rectangle and scroll position (bottom-pinned while following the stream). The choice is shared by transient and pinned windows, later translations and app restarts.

**Blocked by:** 01

**Status:** done

- [x] Footer hosts `A−` / `A+` in every window status; buttons disable at the smallest and largest size; localized tooltips/aria-labels include the current size in zh-CN and en.
- [x] Translated text renders at the chosen size; original text, stopped notice, error message and caret scale proportionally; header title, language badge, provider line, footer labels and monospace error details keep fixed sizes.
- [x] A size change applies immediately without touching the translation, its status or the stream; window geometry is untouched, auto-sized windows re-clamp through the existing rules, and following-at-bottom stays pinned to the bottom.
- [x] The preference is shared by transient and pinned windows and survives a page reload.
- [x] `pnpm check:window` gains a `font-size-adjust` scenario (both sample documents): computed size steps 13 → 15 → 17 px on `A+`, buttons disable at the bounds, the choice survives a second translation and a reload, and the window stays clamped; screenshots are captured.
- [x] `pnpm capture:ui` gains a maximum-size screenshot and the review inventory documents it.
- [x] `pnpm test` and `pnpm build` are green; README Verified counts, spec 0003 acceptance note and the tracker merge log carry the dated evidence from the actual runs.
