# XPDF — AI-first PDF reader (MVP)

Select text in a PDF, translate it with the AI provider you configured, and keep the result in a floating panel. The reader is local-only: documents are never uploaded, and nothing leaves the machine except an explicit translate / model-list / connection-test request.

Spec: [`docs/specs/0001-ai-pdf-reader-mvp.md`](../docs/specs/0001-ai-pdf-reader-mvp.md) · Tickets: [`.scratch/ai-pdf-reader-mvp/`](../.scratch/ai-pdf-reader-mvp/)

## Status

Phase 1 (browser-rendered, mocked AI) and phase 2 (Electron shell, main-process provider calls, OS-protected keys) are implemented.

Verified:

- 43 automated tests: protocol request/stream mapping for all three protocols, translation prompt + service + error taxonomy, browser platform contract, Electron platform contract, and the text-layer selection sentinel's DOM contract (overlay path on engines without the quirk, caret-parking path on Chromium below 148).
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
| `pnpm check:selection` | drive real mouse selection in headless Chrome and verify text-layer selection (needs `pnpm dev` running, plus Chrome or Edge) |
| `pnpm package:win` | build the portable Windows distribution into `release/` (run `pnpm build` first) |

Review deep links in dev mode: `/?sample=sample-en`, `/?sample=sample-long`, `/?route=settings&tab=ai`.

### Distribution

`pnpm build && pnpm package:win` assembles a portable Windows build in `release/`: the folder `XPDF-<version>-win-x64/` plus the same folder zipped. It carries the Electron runtime, `electron/`, and the built renderer — no `node_modules` (the main process needs only Electron and node built-ins).

There is no installer and no code signing in this first cut, so Windows SmartScreen warns on first run, and the app shows the default Electron icon. On hosts where Chromium's sandbox cannot start (this machine is one), launch `XPDF-no-sandbox.cmd` instead of `XPDF.exe`. Profiles, encrypted keys and recents live in `%APPDATA%\XPDF`; set `XPDF_USER_DATA=<dir>` to use another folder. `release/` is gitignored.

## Architecture

- **Renderer** — React 19 + TypeScript + Vite + Tailwind, PDF.js for rendering/text, Zustand for state.
- **Platform seam** (`src/platform`) — the only host boundary: open document, storage, secrets, AI transport, window controls. Browser implementation for phase 1; Electron implementation for phase 2; both share the same contract tests.
- **Providers** (`src/providers`) — provider presets (DeepSeek first), request mapping and SSE parsing for OpenAI Chat Completions, OpenAI Responses and Anthropic Messages. Environment-agnostic.
- **Translation** (`src/translation`) — prompt assembly (target language, paragraph/selection context, custom instructions), streaming service with cancellation and error taxonomy, card state machine.
- **Reader** (`src/reader`, `src/pdf`) — tabs, page rendering, text layer selection (including its `endOfContent` selection sentinel), paragraph extraction for context, thumbnails, outline, find.
- **Desktop** (`electron/main.cjs`) — frameless window, custom `xpdf://` protocol for the built renderer, JSON storage in the user-data directory, OS-encrypted API keys, and the streaming HTTP transport. The renderer sends request shapes with a key placeholder; the main process injects the key and never returns it.

### Text selection across the text layer

PDF.js text layers are absolutely positioned spans, so the empty area past the end of a line is still part of the `.textLayer` box. Left alone, a drag that leaves the line makes the browser resolve the caret to the layer's block end, and the selection jumps to the end of the page (drag past a heading and the whole page gets selected). `src/pdf/textLayerSelection.ts` installs the same `endOfContent` sentinel that the PDF.js viewer's `TextLayerBuilder` uses: while a drag selection is active the layer carries `selecting`, which the viewer stylesheet uses to stretch the sentinel over the layer, so the empty area no longer resolves to the block end. Chromium versions below 148 additionally get the sentinel parked next to the moving end of the selection and made selectable. The sentinel is only active while the pointer is down, so clicking the empty part of a page still clears a selection.

The reader renders `pdfjsLib.TextLayer` directly and installs the sentinel itself; the low-level layer ships without it, which is what made the original build select the rest of the page. `pnpm check:selection` drives the real gestures in Chrome — drag past a line end and back, drag into a lower line's margin, click-empty to clear, and a cross-page drag. It was red before the fix (a 22-character line drag became 1758 characters two pixels past the line's end) and is green now.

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
