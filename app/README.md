# XPDF — AI-first PDF reader (MVP)

Select text in a PDF, translate it with the AI provider you configured, and keep the result in a floating panel. The reader is local-only: documents are never uploaded, and nothing leaves the machine except an explicit translate / model-list / connection-test request.

Spec: [`docs/specs/0001-ai-pdf-reader-mvp.md`](../docs/specs/0001-ai-pdf-reader-mvp.md) · Tickets: [`.scratch/ai-pdf-reader-mvp/`](../.scratch/ai-pdf-reader-mvp/)

## Status

Phase 1 (browser-rendered, mocked AI) and phase 2 (Electron shell, main-process provider calls, OS-protected keys) are implemented.

Verified:

- 32 automated tests: protocol request/stream mapping for all three protocols, translation prompt + service + error taxonomy, browser platform contract, Electron platform contract.
- Browser UI walkthrough: home, reader, selection, translation card, pinned panel, settings.
- Desktop end-to-end against a local OpenAI-compatible mock provider: the main process injects the stored key, streams SSE back over IPC, and the renderer parses it; key hints round-trip through OS credential protection.
- Desktop end-to-end against the **real DeepSeek API**: model fetch returned `deepseek-flash` / `deepseek-v4-pro`, Test Connection reported `连接成功 · 196 ms · deepseek-flash`, and a selected sentence translated into the card (`论注意力、翻译，以及让页面保持在眼前`, provider label `DeepSeek · deepseek-flash`), with show-original and pinning working.

The DeepSeek preset now defaults to `deepseek-flash`, the current model id returned by the API. OpenAI Responses and Anthropic Messages are covered by fixtures and share the same transport path, but have not been exercised against live endpoints.

## Commands

Run from `app/`:

| Command | What it does |
|---|---|
| `pnpm install` | install dependencies |
| `pnpm samples` | regenerate the bundled sample PDFs (EN, ZH, 40-page doc with outline) |
| `pnpm dev` | web app with deterministic mock AI at `http://localhost:5173` |
| `pnpm test` | run the test suite |
| `pnpm build` | typecheck + production renderer build |
| `pnpm electron:dev` | desktop app against the dev server (start `pnpm dev` first) |
| `pnpm electron:start` | desktop app against the built renderer |
| `pnpm mock:provider` | local OpenAI-compatible streaming server on `127.0.0.1:8790` (offline end-to-end checks) |
| `pnpm capture:ui` | drive the web app in headless Chrome and save review screenshots |
| `pnpm verify:samples` | validate the generated sample documents |

Review deep links in dev mode: `/?sample=sample-en`, `/?sample=sample-long`, `/?route=settings&tab=ai`.

## Architecture

- **Renderer** — React 19 + TypeScript + Vite + Tailwind, PDF.js for rendering/text, Zustand for state.
- **Platform seam** (`src/platform`) — the only host boundary: open document, storage, secrets, AI transport, window controls. Browser implementation for phase 1; Electron implementation for phase 2; both share the same contract tests.
- **Providers** (`src/providers`) — provider presets (DeepSeek first), request mapping and SSE parsing for OpenAI Chat Completions, OpenAI Responses and Anthropic Messages. Environment-agnostic.
- **Translation** (`src/translation`) — prompt assembly (target language, paragraph/selection context, custom instructions), streaming service with cancellation and error taxonomy, card state machine.
- **Reader** (`src/reader`, `src/pdf`) — tabs, page rendering, text layer selection, paragraph extraction for context, thumbnails, outline, find.
- **Desktop** (`electron/main.cjs`) — frameless window, custom `xpdf://` protocol for the built renderer, JSON storage in the user-data directory, OS-encrypted API keys, and the streaming HTTP transport. The renderer sends request shapes with a key placeholder; the main process injects the key and never returns it.

## Keys and privacy

- Web dev build: any key value is accepted and kept in `sessionStorage` only; nothing is persisted and no network calls are made.
- Desktop build: keys are encrypted with OS credential protection (`safeStorage`) inside the user-data directory. The renderer can write a key and read back only a masked hint. Keys never appear in logs, storage JSON, or provider error messages.
- No telemetry, analytics, crash reporting, or cloud sync.

## Environment notes (this machine)

- Electron on this host crashes when launched directly from `node_modules` and when Chromium's sandbox cannot initialize. `tools/launch-electron.mjs` therefore copies the Electron runtime to `app/.electron-bin/` (gitignored) and automatically retries with `--no-sandbox --disable-gpu` when the first launch dies during startup. On a normal desktop the first attempt succeeds and the sandbox stays on.
- Local desktop runs use `app/.electron-userdata/` (gitignored) as the user-data directory so settings survive restarts without touching a restricted `%APPDATA%` path.

## Known gaps and deviations

- **Live-endpoint coverage**: DeepSeek has been exercised against the real API; OpenAI Responses and Anthropic Messages remain fixture-tested (same transport path).
- **Find is page-level**: it counts pages containing a match and highlights matches on the navigated page, rather than counting every occurrence across the document.
- **Card placement**: the anchored card always opens below the selection and is clipped to the scrolled content; it does not flip above the selection. Unpinning is always offered, even when the source selection is no longer on the current page.
- **One translation surface at a time**: starting a new translation replaces a pinned panel instead of leaving it open alongside a new anchored card.
- **Drag-and-drop is wired on Home** only; the reader accepts the open-file dialog.
- **Accessibility**: keyboard navigation, focusable actions and Escape handling are implemented; focus is not programmatically moved into the card and completion is not announced through an `aria-live` region.
- No translation history, underline markers, annotations, whole-page translation, or cloud features — exactly the spec's out-of-scope list.
- Light theme only; UI languages zh-CN and en; translation targets zh-CN and en.
