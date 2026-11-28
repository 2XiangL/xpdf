# Feature: Selection action and floating translation window

**Spec:** `docs/specs/0002-floating-translation-window.md`
**Tracker mode:** local files (no project tracker configured yet)
**Status:** ready-for-agent

This iteration revises the selection action, replaces the anchored card / pinned panel split with one floating translation window in transient and pinned modes, and fixes the desktop streaming transport. It supersedes the relevant parts of the MVP tracker's cards, pin panel and transport tickets.

Tickets are not split yet; run `/to-tickets` when implementation starts if a dependency-ordered breakdown is wanted.

| # | Title | Blocked by | Status |
|---|---|---|---|
| 01 | Selection action at the selection's end; persistent while selected; clean text-layer rebuild | none | ready-for-agent |
| 02 | One floating translation window; transient and pinned modes; session lifecycle | 01 | ready-for-agent |
| 03 | Stream deltas as they arrive; partial stop/error; auto-follow | 02 | ready-for-agent |
| 04 | Spec/README/i18n consistency sweep | 01, 02, 03 | ready-for-agent |

