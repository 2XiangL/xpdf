# 01: Walking skeleton — readable PDF in an app shell

**What to build:** `pnpm dev` boots the app to Home; opening a bundled sample PDF (picker or drag-and-drop) renders it in the Reader with real selectable text, continuous scroll and fit-width. Design tokens, the fake desktop window chrome, and the platform adapter (open file, storage) with its browser implementation exist and are contract-tested.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Dev server boots to Home with no runtime errors on a fresh profile.
- [ ] Open-PDF button and drag-and-drop both open a bundled sample; a tab appears with the document title.
- [ ] Pages render lazily in continuous scroll; text is selectable.
- [ ] Fit-width is the default zoom and respects the viewport width.
- [ ] Fake window chrome renders at desktop size (1280×800 target, 1200×760 minimum).
- [ ] Platform contract test: browser open-document returns bytes and a display title.
