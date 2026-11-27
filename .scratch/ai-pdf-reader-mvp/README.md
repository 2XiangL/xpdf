# Feature: AI-first PDF reader — select-to-translate MVP

**Spec:** `docs/specs/0001-ai-pdf-reader-mvp.md`
**Integration branch:** `feat/mvp-ai-pdf-reader`
**Tracker mode:** local files (no project tracker configured yet)

Tickets are dependency-ordered, blockers first. A ticket may start only when every ticket in its "Blocked by" line is complete.

| # | Title | Blocked by |
|---|---|---|
| 01 | Walking skeleton: readable PDF in an app shell | none |
| 02 | Home: recents and continue reading | 01 |
| 03 | Tabs and reader toolbar | 01 |
| 04 | Thumbnails and outline sidebar | 03 |
| 05 | Find in document | 03 |
| 06 | Chinese/English UI and General settings | 02 |
| 07 | AI profiles | 06 |
| 08 | Model picker and connection test (mocked) | 07 |
| 09 | Select text → translated card (happy path) | 03, 07 |
| 10 | Responses and Anthropic protocols | 09 |
| 11 | Card actions, failures, limits | 09 |
| 12 | Pin into a floating panel | 11 |
| 13 | Phase-1 review build | 02, 04, 05, 08, 10, 11, 12 |
| 14 | Electron shell around the same renderer | 13 |
| 15 | Frameless window chrome and geometry | 14 |
| 16 | Secure settings and secrets in Electron | 14 |
| 17 | Real provider calls in the main process | 16 |
| 18 | MVP acceptance pass | 15, 17 |
