# 02: Selection action at the selection's end

**What to build:** Selecting PDF text raises the Translate action at the selection's end instead of above its start, and keeps it there while the selection exists. After a mouse drag, a double-click or a keyboard selection the action sits below the last selected line (flipping above when there is no room), clamped inside the reader viewport; it follows the selection while scrolling and re-clamps to the nearest edge rather than vanishing. It is removed only when the selection itself is cleared, and pressing Translate (or the existing shortcut) consumes the selection. Zoom and fit-width reflow rebuild the text layer cleanly and clear the selection, so selection stays reliable after a view change. Translation still opens today's card in this ticket.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The action appears at the selection's end after drag, double-click and keyboard selection, below the last line and flipped above when there is no room, clamped inside the reader viewport.
- [ ] Wheel and page scrolling with a live selection reposition and re-clamp the action; the selection highlight and the action remain until the selection is cleared.
- [ ] A click that collapses the selection, Escape, tab or document switch, leaving the reader and zoom all clear the selection and the action; no action appears for empty, non-text or chrome selections.
- [ ] Zoom and fit-width reflow leave a single clean text layer (no duplicated spans) and selection remains usable afterwards.
- [ ] Pressing the action or the existing shortcut consumes the selection and still opens today's translation card.
- [ ] The placement resolver has unit tests for below, flip, horizontal clamp, off-screen end and multi-line cases.
- [ ] The Chrome CDP selection harness (with its CDP client extracted for reuse) verifies the drag, scroll-persistence and clear scenarios on both sample documents, and passes.
- [ ] Typecheck and production build pass; existing tests stay green.
