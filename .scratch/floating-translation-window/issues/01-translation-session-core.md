# 01: Prefactor — DOM-free translation session core

**What to build:** No user-visible change. Move the translation lifecycle out of the React layer into a DOM-free session module that owns status, accumulated text, abort handling, single-flight supersede, the error model, and the mode/geometry fields later tickets need. Components render a snapshot of the session and dispatch intents; the current anchored card and pinned panel must keep working exactly as they do today, so the later window rework changes the surface rather than rewriting the lifecycle.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The translation lifecycle is owned by a DOM-free session module; UI components render its snapshot and dispatch intents rather than owning lifecycle state.
- [ ] Today's app behaviour is unchanged: translate still streams into the anchored card, pinning still opens the panel, stop closes the card, and errors and retry behave as before.
- [ ] Session tests cover start → streaming → complete, superseded requests aborting, error classification and retry, and dismissal; existing translation, protocol and platform tests stay green.
- [ ] Typecheck, production build and the existing browser walkthrough pass.
