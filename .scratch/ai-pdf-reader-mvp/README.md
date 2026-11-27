# Feature: AI-first PDF reader — select-to-translate MVP

**Spec:** `docs/specs/0001-ai-pdf-reader-mvp.md`
**Integration branch:** `feat/mvp-ai-pdf-reader`
**Tracker mode:** local files (no project tracker configured yet)

Tickets are dependency-ordered, blockers first. A ticket may start only when every ticket in its "Blocked by" line is complete.

| # | Title | Blocked by | Status |
|---|---|---|---|
| 01 | Walking skeleton: readable PDF in an app shell | none | done |
| 02 | Home: recents and continue reading | 01 | done |
| 03 | Tabs and reader toolbar | 01 | done |
| 04 | Thumbnails and outline sidebar | 03 | done |
| 05 | Find in document | 03 | done |
| 06 | Chinese/English UI and General settings | 02 | done |
| 07 | AI profiles | 06 | done |
| 08 | Model picker and connection test (mocked) | 07 | done |
| 09 | Select text → translated card (happy path) | 03, 07 | done |
| 10 | Responses and Anthropic protocols | 09 | done |
| 11 | Card actions, failures, limits | 09 | done |
| 12 | Pin into a floating panel | 11 | done |
| 13 | Phase-1 review build | 02, 04, 05, 08, 10, 11, 12 | done |
| 14 | Electron shell around the same renderer | 13 | done |
| 15 | Frameless window chrome and geometry | 14 | done |
| 16 | Secure settings and secrets in Electron | 14 | done |
| 17 | Real provider calls in the main process | 16 | done |
| 18 | MVP acceptance pass | 15, 17 | done, except a live third-party key check still to be run by the user |

Implementation commits:

- `612a5df` — phase 1 (tickets 01–13): reader, translation card, AI settings, mock AI, tests, sample PDFs.
- `6bc2f57` — phase 2 (tickets 14–17): Electron shell, IPC transport, OS-protected keys, frameless window, local-provider verification.
- Ticket 18: verified end-to-end in Electron against a local OpenAI-compatible mock provider (streaming, key injection, cancellation-capable transport, pinning). A real DeepSeek key has not been entered yet; that is the one remaining acceptance item the user must run.
