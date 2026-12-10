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
| 18 | MVP acceptance pass | 15, 17 | done |

Implementation commits:

- `612a5df` — phase 1 (tickets 01–13): reader, translation card, AI settings, mock AI, tests, sample PDFs.
- `6bc2f57` — phase 2 (tickets 14–17): Electron shell, IPC transport, OS-protected keys, frameless window, local-provider verification.
- Ticket 18 acceptance run against the real DeepSeek API: model fetch (`deepseek-flash`, `deepseek-v4-pro`), connection test (`连接成功 · 196 ms · deepseek-flash`), select → translate (`论注意力、翻译，以及让页面保持在眼前`), show-original, and pin all verified in the production Electron build. The DeepSeek preset now defaults to `deepseek-flash`.
- 2026-12-04 — scanned-PDF fix on `dsh-fff37bab-b266`: pdf.js now receives `wasmUrl` and the app ships its WebAssembly decoders at `/pdfjs/wasm/`, so the JBIG2 body pages of the 611-page reference scan render instead of blank. Gates: `pnpm test` (101 tests in 10 files), `pnpm build`, `pnpm check:scan` 5/5 (pages 1/28/29/60/120); evidence recorded in `app/README.md` and spec 0001's Testing Decisions.
- 2026-12-10 — prompt placement fix on `dsh-dfb1f14b-281d`: paragraph context and the document title moved from the user message into the system message as labelled background, so translation-specialised models such as Hunyuan-MT translate only the selection instead of returning the context with it. Gates: `pnpm test` (112 tests in 11 files), `pnpm build`; live SiliconFlow `tencent/Hunyuan-MT-7B` check went red before the fix and green after for paragraph mode on a synthetic repro while selection-only mode stayed correct. The reported page-1 paragraph-prefix selection still returned the whole paragraph; the next line's model-kind follow-up addresses it. Evidence recorded in `app/README.md` and in spec 0001's Prompt and input contract and Testing Decisions.
- 2026-12-10 — translation-only model kind follow-up on `dsh-dfb1f14b-281d`: a paragraph-prefix selection still returned the whole paragraph because Hunyuan-MT translates any related background in the request, system message included, whatever the prompt shape. Profiles now record a general-purpose / translation-only model kind, pre-filled from the model id and user-editable; translation-only profiles never send the paragraph and existing profiles are classified on load. Gates: `pnpm test` (120 tests in 13 files), `pnpm build`; live SiliconFlow `tencent/Hunyuan-MT-7B` check with the translation-only profile sent no paragraph and returned only the selection translation. Evidence recorded in `app/README.md` and spec 0001.
- 2026-12-10 — post-review hardening on `dsh-dfb1f14b-281d`: the profile editor now keeps a stored or user-picked model kind when the model changes or the model picker auto-fills a fetched model (previously an edit re-ran the classifier and silently lost the override), bare Tower ids and TranslateGemma classify as translation-only, corrupt stored profiles no longer abort startup, the model-kind and context hints no longer claim selection-only mode sends nothing, the unused profile-list badge and generic classifier pattern were removed, and the review inventory now captures the profile editor. A Standards/Spec review pass over the branch was fixed before merge (shared capture input helpers, AGENTS gate rows, evidence wording reconciled with what was actually run). Gates: `pnpm test` (126 tests in 13 files), `pnpm build`, `pnpm capture:ui` (26 screenshots, including editor prefill/override, model picker and connection test). Evidence recorded in `app/README.md` and spec 0001's Testing Decisions.
- 2026-12-10 — merged to `main` (`f24b32c`). The floor gates were re-run on the merged result: `pnpm test` (126/126 in 13 files), `pnpm build` clean, and `pnpm capture:ui` wrote the 26-screenshot inventory including the model-kind prefill/override, model picker and connection test.
