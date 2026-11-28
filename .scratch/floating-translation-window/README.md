# Feature: Selection action and floating translation window

**Spec:** `docs/specs/0002-floating-translation-window.md`
**Tracker mode:** local files (no project tracker configured yet)
**Status:** ready-for-agent

This iteration revises the selection action, replaces the anchored card / pinned panel split with one floating translation window in transient and pinned modes, and fixes the desktop streaming transport. It supersedes the relevant parts of the MVP tracker's cards, pin panel and transport tickets.

Tickets are dependency-ordered; a ticket may start only when every ticket in its `Blocked by` line is complete. The frontier is **01** and **02**.

| # | Title | Blocked by | Status |
|---|---|---|---|
| 01 | Prefactor: DOM-free translation session core | none | ready-for-agent |
| 02 | Selection action at the selection's end; persistent while selected; clean zoom rebuild | none | ready-for-agent |
| 03 | One floating translation window with transient and pinned modes | 01, 02 | ready-for-agent |
| 04 | Stream translation deltas as they arrive | 03 | ready-for-agent |
| 05 | Docs, i18n, known gaps and acceptance evidence | 01, 02, 03, 04 | ready-for-agent |

