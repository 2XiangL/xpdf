# 16: Secure settings and secrets in Electron

**What to build:** Settings and recents persist in the user-data directory; API keys are encrypted with OS credential protection and are write-only from the renderer. The contract suite proves keys cannot be read back, and everything survives a restart.

**Blocked by:** 14

**Status:** ready-for-agent

- [ ] Settings and recents live under the user-data directory and survive restart.
- [ ] Saved API keys are encrypted with OS credential protection.
- [ ] The renderer can write a key but never read it back; only a masked hint is exposed.
- [ ] Contract suite covers settings round-trip and write-only secrets in the Electron implementation.
- [ ] No provider error message or log ever contains a key.
