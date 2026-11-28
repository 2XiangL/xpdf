# 03: One floating translation window with transient and pinned modes

**What to build:** Every translation opens in the same floating window in viewport coordinates near the selection action, draggable by its header and resizable, clamped inside the app window. A transient window dismisses on outside click, Escape, close or a new translation, and survives scroll, zoom and app-window resize; it closes on tab or document switch and when leaving the reader. Pinning turns it into a persistent stage: outside clicks and Escape no longer dismiss it, it survives tab and document switches, hides on Home and Settings and is restored on return, and every later translation streams into the same window at the same position and size. Closing a pinned window or closing the last document ends pin mode; Unpin returns to transient at the same geometry. Stop and mid-stream failures keep the partial translation with a stopped or error status and Retry. Window controls live in the header; content actions stay in the footer. Mode and geometry are session-only.

**Blocked by:** 01, 02

**Status:** ready-for-agent

- [ ] The window opens near the action in viewport coordinates and never moves or closes due to document scrolling, zooming or app-window resizing; drag by header and resize are clamped inside the app window.
- [ ] Transient mode implements the dismissal matrix (outside click, Escape, close, replacement) and closes on tab or document switch and on leaving the reader.
- [ ] Pinned mode ignores outside click and Escape, survives tab and document switches, hides on Home and Settings and restores on return, and later translations stream into the same window at the remembered geometry.
- [ ] Pin works in any status; Unpin returns to transient at the same position and size; closing ends pin mode; closing the last document discards the translation and ends pin mode; restart resets everything.
- [ ] Stop keeps partial text with a stopped status and Retry; a mid-stream failure keeps partial text with an explained error and Retry; Retry keeps mode and geometry; Copy copies partial text.
- [ ] The header hosts pin and close; the footer hosts Copy, Show original, Stop and Retry; new strings exist in Simplified Chinese and English.
- [ ] Session tests cover status transitions, the dismissal matrix, mode inheritance, geometry memory and lifecycle rules.
- [ ] CDP scenarios cover the fixed window on scroll, outside click versus pinned, pin inheritance across a second translation, and close and unpin; review screenshots are captured.
- [ ] Typecheck and production build pass; existing tests stay green.
