# Feature: Selection action and floating translation window

**Spec:** `docs/specs/0002-floating-translation-window.md`
**Tracker mode:** local files (no project tracker configured yet)
**Status:** done — manual real-DeepSeek desktop check passed; `main` includes this branch and the post-merge review pass (2026-11-30).

This iteration revises the selection action, replaces the anchored card / pinned panel split with one floating translation window in transient and pinned modes, and fixes the desktop streaming transport. It supersedes the relevant parts of the MVP tracker's cards, pin panel and transport tickets.

Tickets are dependency-ordered; all five tickets are done, the follow-up review-fix pass is merged, and the user's manual real-DeepSeek desktop check passed on 2026-11-29. `main` now includes this branch and the post-merge review pass.

| # | Title | Blocked by | Status |
|---|---|---|---|
| 01 | Prefactor: DOM-free translation session core | none | done |
| 02 | Selection action at the selection's end; persistent while selected; clean zoom rebuild | none | done |
| 03 | One floating translation window with transient and pinned modes | 01, 02 | done |
| 04 | Stream translation deltas as they arrive | 03 | done |
| 05 | Docs, i18n, known gaps and acceptance evidence | 01, 02, 03, 04 | done |

## Merge log

- 2026-11-29 — merged `review-fixes` (`a07f1bd`, 10 commits on `b97852e`) into `feat/floating-translation-window` as `24c143a` (`merge: address code review findings`): shared CDP harness plumbing, window vocabulary rename, selection end taken from the selection focus node, remembered pinned geometry, auto-height clamping, retained resized transient size, the `useSelectionAction` extraction, and the provider-stream middle man removed; spec 0002 and `app/README.md` evidence refreshed. Re-verified on the merged branch: 95 unit tests in 9 files, typecheck and production build clean, selection harness 30/30, window harness 32/32, streaming harness 7/7.
- 2026-11-29 — manual real-DeepSeek desktop acceptance passed on the new surface (selection action while scrolling, token-by-token streaming, pinning across a second translation, close/unpin, partial Stop). `main` was fast-forwarded to the integration branch tip; automated gates remained green (95 unit tests in 9 files, selection 30/30, window 32/32, streaming 7/7).

- 2026-11-30 — fast-forwarded `main` to the 2026-11-29 post-merge review pass (`839196a`..`d0dab74`, with this tracker record). The new-run two-axis review of `a18468f...b4b658e` found an unclamped remembered pinned rect, an early action flip (`gap` double-counted in the flip threshold) and a selection filter that only checked the selection's start; all three were fixed test-first (session seam, selection-placement seam, and a real-engine selection-harness scenario). The window-geometry test is now documented as the fourth unit seam (spec 0002 amended, spec 0001/README counts refreshed), and a follow-up review corrected the seam wording and hardened the harness assertion. Re-verified: 98 unit tests in 9 files, typecheck and production build clean, selection harness 32/32, window harness 32/32; the streaming harness was not re-run (unaffected, 7/7 at `b4b658e`).

