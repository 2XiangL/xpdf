# 12: Pin into a floating panel

**What to build:** Pinning the translation card detaches it into a draggable, resizable in-app panel that survives scrolling, page changes, tab switches and closing the source tab. Only one pinned panel exists; pinning a new translation replaces it. Unpin is only available while the source selection is visible on the current page; click-away and Escape never dismiss a pinned panel.

**Blocked by:** 11

**Status:** ready-for-agent

- [ ] Pin turns the card into a floating panel with drag and resize.
- [ ] The pinned panel survives scroll, page changes and tab switches.
- [ ] Closing the source tab leaves the pinned panel open.
- [ ] Pinning a second translation replaces the first panel.
- [ ] Unpin is enabled only when the source selection is visible on the current page; closing always works.
- [ ] Click-away and Escape dismiss only the anchored card.
