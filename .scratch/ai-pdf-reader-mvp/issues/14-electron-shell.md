# 14: Electron shell around the same renderer

**What to build:** The app runs as an Electron desktop application with the renderer unchanged. An Electron platform implementation (file open, storage, transport, window controls) passes the same contract suite as the browser implementation, and phase-1 behavior is identical inside the desktop app.

**Blocked by:** 13

**Status:** ready-for-agent

- [ ] Electron app launches and renders the same UI as the browser build.
- [ ] Open-document works through the native file dialog and window drag-and-drop.
- [ ] The Electron platform implementation passes the shared contract suite.
- [ ] Phase-1 mock translation behavior is identical in Electron.
- [ ] Renderer runs with context isolation on, Node integration off.
