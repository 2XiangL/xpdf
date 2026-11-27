# 17: Real provider calls in the main process

**What to build:** The renderer translates through IPC; the main process performs the streaming HTTP request with cancellation and error mapping. A real DeepSeek profile entered through the settings UI translates end to end. Live model fetch and connection test work through the same path.

**Blocked by:** 16

**Status:** ready-for-agent

- [ ] A real DeepSeek profile streams a translation into the card end to end.
- [ ] Cancelling stops the main-process request and the provider receives no further work.
- [ ] Live model fetch populates the picker; live connection test reports latency or a mapped error.
- [ ] Each error category is produced by the real path and matches its localized card message.
- [ ] Keys are used only in the main process and never returned to the renderer.
