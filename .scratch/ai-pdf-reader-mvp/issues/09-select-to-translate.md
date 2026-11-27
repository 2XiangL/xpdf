# 09: Select text → translated card (happy path)

**What to build:** Selecting text in the reader raises a mini-toolbar with Translate; choosing it (or the keyboard shortcut) streams a translation from the active profile into a card anchored at the selection. The request carries the document title and the enclosing paragraph (respecting context mode). The card shows streaming text, a completion state, and a provider/model/target-language label.

**Blocked by:** 03, 07

**Status:** ready-for-agent

- [ ] Selecting text shows the mini-toolbar with Translate; empty or non-text selections show nothing.
- [ ] Translate streams mock deltas into a card anchored to the selection; keyboard shortcut does the same.
- [ ] The prompt includes document title and paragraph context in paragraph mode, and selection only in selection-only mode.
- [ ] The card label shows provider, model and target language.
- [ ] Translation service and SSE parser pass fixture tests for the OpenAI-compatible protocol.
- [ ] The card dismisses on click-away or Escape and a new selection replaces the old request.
