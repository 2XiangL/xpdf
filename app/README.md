# XPDF — AI-first PDF reader (MVP)

Select text in a PDF, translate it with the AI provider you configured, and keep the result in a floating translation window. The reader is local-only: documents are never uploaded, and nothing leaves the machine except an explicit translate / model-list / connection-test request.

Specs: [MVP](../docs/specs/0001-ai-pdf-reader-mvp.md) · [selection action and floating translation window](../docs/specs/0002-floating-translation-window.md) · [translation window font size](../docs/specs/0003-translation-window-font-size.md) · Tickets: [MVP](../.scratch/ai-pdf-reader-mvp/) · [floating window](../.scratch/floating-translation-window/) · [font size](../.scratch/translation-window-font-size/)

## Status

Phase 1 (browser-rendered, mocked AI) and phase 2 (Electron shell, main-process provider calls, OS-protected keys) are implemented. The floating-window revision in spec 0002 and the font-size addition in spec 0003 also ship:

- **Selection action.** A Translate action appears at the end of the live PDF selection: below the last selected line, flipped above when there is no room, clamped inside the reader viewport. It follows the selection while the reader scrolls and re-clamps to the nearest edge when the end leaves the viewport; it is dismissed only when the selection is cleared (click-away, Escape, leaving the reader, switching documents, or zooming). Translate or Ctrl+Shift+E consumes the selection.
- **One floating window, two modes.** Results stream into a viewport-fixed window that survives scroll, zoom and app-window resize. Transient mode dismisses on outside click, Escape, close or a new translation. Pinning turns it into a session-scoped stage that ignores outside clicks and Escape, survives tab and document switches, hides on Home and Settings and is restored when the reader returns; later translations replace the content at the same position and size. Unpin returns it to transient, close ends pin mode, and closing the last document resets both.
- **Partial results survive interruption.** Requesting, streaming, complete, stopped and error are explicit states. Stop keeps the received text with a stopped notice and Retry; a mid-stream failure keeps the text with a localized error and Retry; Copy copies partial output. Streaming text follows the newest token while the reader is at the bottom and stops following when scrolled up.
- **Real streaming transport.** Desktop stream start is fire-and-forget: the main process emits provider bytes as chunk events while reading, and the renderer consumes delta/done/error events keyed by request id. Provider idleness is judged per token (30 s) with a 120 s overall limit, instead of the old accidental total cap.
- **Clean text layer.** Zoom and fit-width reflow rebuild the PDF.js text layer instead of appending to it, reinstall the single selection sentinel, and clear the selection.
- **Adjustable translation text size.** The floating window footer carries `A−` / `A+` over six fixed sizes (11/13/15/17/19/21 px, default 13). The translated passage takes the chosen size, and the waiting/streaming status line, original text, stopped notice, error message and streaming caret scale proportionally while the window chrome keeps its fixed sizes. The choice is an app preference shared by transient and pinned windows, later translations and restarts; a missing or invalid stored value falls back to the default, and changing the size never moves or resizes the window by itself.
- **Model-safe prompt.** The user message carries only the selected text; the document title and, in paragraph mode, the surrounding paragraph travel in the system message as background that is never translated for general-purpose models. Because translation-only models (Hunyuan-MT, Qwen-MT, NLLB and peers) translate system-message background too, every profile records a model kind that the editor pre-fills from the model id and the user can override; a saved profile keeps its stored kind when its model changes or the picker auto-fills a fetched model. A translation-only profile never sends the surrounding paragraph, so paragraph mode sends the selection plus the document title as background, never the paragraph.

## Verified

Automated and browser evidence recorded on 2026-11-29, 2026-12-04, 2026-12-09 and 2026-12-10:

- **Unit suite:** 126 tests in 13 files, all green — protocol request/stream mapping for all three protocols (12), translation prompt/service/error taxonomy/per-token timeouts (14), model-kind classification, profile migration and the editor prefill/override decision (10), DOM-free translation session (29), selection-action placement resolver (11), floating-window geometry (3), translation window font-size seam (11), renderer Electron stream adapter (9), main-process stream loop with a fake fetch (6), browser platform contract (4), the text-layer selection sentinel DOM contract (11), pdf.js wasm asset URL resolution (3), and settings hydration through `loadPreferences` (3).
- **Typecheck:** `tsc --noEmit` (run through `pnpm build`) clean.
- **Production build:** `vite build` (run through `pnpm build`) clean; Vite reports only the existing >500 kB chunk warning (PDF.js worker plus the app bundle).
- **Real-engine selection harness:** 32/32 scenarios on the two sample documents (16 per sample: 4 sentinel gestures plus 12 selection-action scenarios, including a backward drag that must leave the action at the range's focus line and a scripted selection that reaches into the translation window raising no action), in headless Chrome 158 (re-run 2026-12-09 after the shared mock-profile seed change).
- **Real-engine window harness:** 34/34 checks on both samples (17 per sample) — opens near the action, fixed on scroll/zoom/app resize, transient outside-click dismissal, pinned ignores outside click and Escape, pin/Unpin, pin inheritance across a second translation, remembered pinned geometry, close ending pin mode, Stop/Retry partial text, resize/drag clamping, auto-height clamping so content growth cannot push the footer off-screen, an explicit size surviving the next translation, and the font-size scenario: `A+` steps the rendered translation text 13 → 15 → 17 px, the controls disable at 11 and 21 px, and the chosen size survives a second translation and a page reload (the scenario marks the old document first, so the reload assertion cannot pass against the pre-reload page).
- **Real-engine streaming harness:** 7/7 on the browser mock with the slow demo state — requesting -> streaming -> complete, 60+ growing polls across roughly 9 s of streaming, auto-follow at the bottom, following stops on scroll-up and resumes at the bottom (re-run 2026-12-09 after the shared mock-profile seed change).
- **Prompt placement against a translation-specialised model (2026-12-10):** live SiliconFlow `tencent/Hunyuan-MT-7B` over OpenAI Chat Completions. With the previous prompt, paragraph mode returned the translated document title and paragraph context instead of the selected text; with the title and paragraph moved into the system message, paragraph mode returned only the selection's translation for a synthetic repro, and selection-only mode was unchanged.
- **Translation-only model kind (2026-12-10):** further live checks showed that a related paragraph in the request is unsafe for this model in any position — system message, user message, chat history, XML tags or extra warnings all returned the translated paragraph instead of the selection, and the model card documents a plain segment-translation template with no context role. With the profile marked translation-only, the live request through the real prompt builder, OpenAI-chat request mapping and SSE parser sent the title but no paragraph and returned only the selection translation (99–101 characters for the reported paragraph-prefix selection, no context markers). Profiles saved before the field existed are classified on load, so the reported profile migrated automatically when the desktop app was restarted with the new renderer in that same run; `tests/settings-hydration.test.ts` now pins that load path.
- **Scanned reference PDF:** the 611-page image-only reference scan now renders through the app's document loader; `pnpm check:scan` (2026-12-04) reports ink on pages 1, 28, 29, 60 and 120 (1.000, 0.179, 0.137, 0.105, 0.097). Before the fix the JBIG2 body pages were blank while page 1 (DCT) rendered; screenshots are the gitignored `.screenshots/scan-page-*.png`.
- **Review walkthrough:** `pnpm capture:ui` writes the 26-screenshot inventory listed under Review inventory (re-run 2026-12-10, including the profile editor's model-kind prefill, the picked-kind survival across a model edit, the fetched-model picker and connection test).
- **Desktop Electron + local mock provider:** ticket 04 recorded fast and slow runs showing token-by-token growth and no false 30-second cap. That evidence was not re-run for this documentation ticket.
- **Desktop real DeepSeek:** the earlier MVP card flow was verified against the live API (model fetch returned `deepseek-flash` / `deepseek-v4-pro`; Test Connection reported `连接成功 · 196 ms · deepseek-flash`; a selected sentence translated with provider label `DeepSeek · deepseek-flash`). The floating-window revision's manual real-DeepSeek check passed on 2026-11-29 (see Acceptance below).

The DeepSeek preset defaults to `deepseek-flash`, the current model id returned by the API. OpenAI Responses and Anthropic Messages are covered by fixtures and share the same transport path, but have not been exercised against live endpoints.

**Acceptance:** the manual desktop check with a real DeepSeek key on the new surface — selection action while scrolling, token-by-token streaming, pinning across a second translation, close/unpin, and partial Stop — passed on 2026-11-29; `main` now includes this revision and the post-merge review pass. The font-size addition was accepted on 2026-12-09 through the automated gates above; it needed no desktop run because it does not touch the platform seam. The prompt placement fix was accepted on 2026-12-10 through the unit and build gates plus the live Hunyuan-MT check above; it changes prompt assembly only and needed no desktop run. The translation-only model kind followed the same day, for models that translate prompt background too. The 2026-12-10 post-review hardening changed only the editor/prefill and hydration decisions, the classifier families, strings and capture evidence; the same unit, build and walkthrough gates apply.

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
| `pnpm mock:provider` | local OpenAI-compatible streaming server on `127.0.0.1:8790`; `MOCK_PROVIDER_DELAY_MS` (default 50) sets chunk spacing for fast/slow desktop runs |
| `pnpm capture:ui` | drive the web app in headless Chrome and write the 26-screenshot review inventory to `.screenshots/`; needs `pnpm dev` running plus Chrome or Edge |
| `pnpm verify:samples` | validate the generated sample documents |
| `pnpm check:selection` | 16 real selection + selection-action scenarios per sample document (32 total); needs `pnpm dev` running plus Chrome or Edge |
| `pnpm check:window` | 17 real window lifecycle checks per sample document (34 total), including the font-size scenario; needs `pnpm dev` running plus Chrome or Edge |
| `pnpm check:streaming` | 7 real streaming, status-timeline and auto-follow checks; needs `pnpm dev` running plus Chrome or Edge |
| `pnpm check:scan` | renders pages 1, 28, 29, 60 and 120 of the scanned reference PDF and asserts each carries ink (skips when the file is absent); needs `pnpm dev` running plus Chrome or Edge |
| `pnpm package:win` | build the portable Windows distribution into `release/` (run `pnpm build` first) |

Review deep links in dev mode: `/?sample=sample-en`, `/?sample=sample-long`, `/?route=settings&tab=ai`.

### Distribution

`pnpm build && pnpm package:win` assembles a portable Windows build in `release/`: the folder `XPDF-<version>-win-x64/` plus the same folder zipped. It carries the Electron runtime, `electron/`, and the built renderer — no `node_modules` (the main process needs only Electron and node built-ins).

There is no installer and no code signing in this first cut, so Windows SmartScreen warns on first run, and the app shows the default Electron icon. On hosts where Chromium's sandbox cannot start (this machine is one), launch `XPDF-no-sandbox.cmd` instead of `XPDF.exe`. Profiles, encrypted keys and recents live in `%APPDATA%\XPDF`; set `XPDF_USER_DATA=<dir>` to use another folder. `release/` is gitignored.

## Review inventory

`pnpm capture:ui` seeds a mock OpenAI-chat profile in browser localStorage and uses the dev demo states to walk every state below. Screenshots land in the gitignored repository-root `.screenshots/` directory:

- `01-home.png` — configured Home with the seeded mock profile.
- `02-reader.png` — sample document open.
- `03-selection-action-end.png` — Translate at the end of a multi-line selection.
- `04-selection-action-scrolled.png` — action and selection highlight kept, and the action re-clamped, after wheel scrolling.
- `05-transient-requesting.png` — transient window in the requesting state.
- `06-transient-streaming.png` — transient window streaming token by token.
- `07-transient-stopped.png` — Stop keeps the partial text with the stopped notice and Retry.
- `08-transient-complete.png` — complete translation.
- `08b-translation-font-size-max.png` — the maximum content size (21 px) in the footer size controls.
- `09-pinned.png` — pinned stage.
- `10-pinned-reused.png` — a second translation streaming into the same pinned stage at the same geometry.
- `11-unpinned.png` — Unpin returned the window to transient at the same geometry.
- `12-settings-pinned-hidden.png` — pinned stage hidden on Settings.
- `12b-home-pinned-hidden.png` — pinned stage hidden on Home.
- `13-reader-pinned-restored.png` — pinned stage restored on returning to the reader from Settings.
- `13b-reader-pinned-restored-from-home.png` — pinned stage restored on returning to the reader from Home.
- `14-window-closed.png` — closed window; pin mode ended.
- `15-transient-error.png` — transient window in the localized error state (forced with the auth-error demo state).
- `16-settings-ai.png` — Settings: AI providers.
- `16b-settings-ai-edit.png` — the profile editor for the seeded profile: editable fields including Model type and its hint.
- `16c-settings-ai-model-kind-prefill.png` — add-provider dialog with `tencent/Hunyuan-MT-7B` in Model; Model type pre-filled Translation-only.
- `16d-settings-ai-model-kind-override.png` — after picking General-purpose and changing the model id to `Qwen/Qwen-MT`, Model type stays General-purpose (a pick is not silently reclassified).
- `16e-settings-ai-model-picker.png` — the fetched model list in the picker; the auto-picked model goes through the same model-kind rule.
- `16f-settings-ai-test-ok.png` — Test connection reports `Connected · … ms · deepseek-flash`.
- `17-settings-general.png` — Settings: General, including the demo-state control.
- `18-reader-long.png` — the 40-page sample document.

The check harnesses also write state screenshots to the same `.screenshots/` directory (`sample-en-*.png`, `sample-zh-*.png`, `streaming-final.png`, `scan-page-*.png`). The shared CDP plumbing lives in `tools/cdp-client.mjs`: launch/connect/evaluate/input/screenshot, plus the mock-profile seed, the floating-window state reader, line selection, element-gone waiting and the scenario recorder that the capture flow and all four harnesses reuse.

## Architecture

- **Renderer** — React 19 + TypeScript + Vite + Tailwind, PDF.js for rendering/text, Zustand for state.
- **Platform seam** (`src/platform`) — the only host boundary: open document, storage, secrets, AI transport, window controls. The browser mock and the Electron bridge implement it; both share the same contract tests. Transport is event-driven: `streamStart` returns once the host accepts the request, then chunk/done/error events arrive keyed by request id.
- **Providers** (`src/providers`) — provider presets (DeepSeek first), request mapping and SSE parsing for OpenAI Chat Completions, OpenAI Responses and Anthropic Messages. Environment-agnostic.
- **Translation** (`src/translation`) — prompt assembly (target language, paragraph/selection context, custom instructions); a DOM-free translation session that owns status, accumulated text, error, mode, geometry and session lifecycle; a DOM-free font-size seam that owns the six reader-adjustable content sizes and the proportional ratios of the secondary content text; the floating window component; and the streaming service with cancellation, a per-token idle timeout and an overall limit.
- **Reader** (`src/reader`, `src/pdf`) — tabs, page rendering, the selection action and its placement resolver, text-layer selection (including the `endOfContent` selection sentinel), viewport rebuilds, paragraph extraction for context, thumbnails, outline, find.
- **Desktop** (`electron/main.cjs`, `electron/provider-stream.cjs`) — frameless window, custom `xpdf://` protocol for the built renderer, JSON storage in the user-data directory, OS-encrypted API keys, and the non-blocking streaming HTTP transport. The renderer sends request shapes with a key placeholder; the main process injects the key and never returns it.
- **Real-engine tools** (`tools/`) — `cdp-client.mjs` (launch/connect/evaluate/input/screenshot and the shared harness helpers), the check harnesses (`selection-check`, `translation-window-check`, `streaming-check`, `scan-check`), the mock provider and the Electron launcher.

### Text selection across the text layer

PDF.js text layers are absolutely positioned spans, so the empty area past the end of a line is still part of the `.textLayer` box. Left alone, a drag that leaves the line makes the browser resolve the caret to the layer's block end, and the selection jumps to the end of the page (drag past a heading and the whole page gets selected). `src/pdf/textLayerSelection.ts` installs the same `endOfContent` sentinel that the PDF.js viewer's `TextLayerBuilder` uses: while a drag selection is active the layer carries `selecting`, which the viewer stylesheet uses to stretch the sentinel over the layer, so the empty area no longer resolves to the block end. Chromium versions below 148 additionally get the sentinel parked next to the moving end of the selection and made selectable. The sentinel is only active while the pointer is down, so clicking the empty part of a page still clears a selection.

The reader renders `pdfjsLib.TextLayer` directly and installs the sentinel itself. On every page-viewport rebuild (zoom, fit-width reflow, or an app resize that changes the fit scale) the layer is cleared, rebuilt, and given a fresh sentinel. `pnpm check:selection` drives the real gestures in Chrome/Edge on both sample documents: 16 scenarios per sample, 32 in total. The sentinel scenarios cover drag-past-line-end-and-back, drag-into-a-lower-line's-margin, click-empty-to-clear and a cross-page drag; the selection-action scenarios cover placement at the end and after a backward drag (the action follows the range's focus line), persistence and re-clamping while scrolling, Escape, hiding during a drag, zoom clearing and rebuilding a single layer, a fresh action after zoom, double-click, keyboard selection, both Translate and Ctrl+Shift+E consuming the selection, and a scripted selection that reaches into the translation window raising no action. It was red before the sentinel fix (a 22-character line drag became 1758 characters two pixels past the line's end) and is green now.

## Keys and privacy

- Web dev build: any key value is accepted and kept in `sessionStorage` only; nothing is persisted and no network calls are made.
- Desktop build: keys are encrypted with OS credential protection (`safeStorage`) inside the user-data directory. The renderer can write a key and read back only a masked hint. Keys never appear in logs, storage JSON, or provider error messages.
- No telemetry, analytics, crash reporting, or cloud sync.

## Environment notes (this machine)

- Electron on this host crashes when launched directly from `node_modules` and when Chromium's sandbox cannot initialize. `tools/launch-electron.mjs` therefore copies the Electron runtime to `app/.electron-bin/` (gitignored) and automatically retries with `--no-sandbox --disable-gpu` when the first launch dies during startup. On a normal desktop the first attempt succeeds and the sandbox stays on.
- Local desktop runs use `app/.electron-userdata/` (gitignored) as the user-data directory so settings survive restarts without touching a restricted `%APPDATA%` path.
- Vite binds `::1` on this host, so the real-engine tools probe `http://localhost:5173/` rather than a bare IPv4 address.
- The real-engine tools drive headless Chromium, which needs its multi-process IPC channels. Under a host process sandbox that denies them, Chromium exits during startup with an access-denied mojo error (`mojo/public/cpp/platform/platform_channel.cc`), and the checks/capture must run with the process sandbox disabled; the 2026-12-09 evidence above was produced that way.

## Known gaps and deviations

- **Live-endpoint coverage:** the MVP card flow was verified against DeepSeek; prompt placement and the translation-only model kind were verified against a live SiliconFlow Hunyuan-MT-7B profile (OpenAI Chat Completions) on 2026-12-10; OpenAI Responses and Anthropic Messages remain fixture-tested (same transport path). The floating-window revision's manual real-DeepSeek check passed on 2026-11-29.
- **Model-kind detection is a heuristic:** a new profile's editor pre-fills the kind from the model id, recognises known translation-only families and lets the user override it; a saved profile keeps its stored kind when its model changes or the picker auto-fills a fetched model, and profiles saved before the field existed are classified on load. A new translation family needs either the manual override or a classifier update, and an unrecognised model left on general-purpose can still return paragraph context.
- **Settings hydration:** loading stored preferences is unit-tested through `loadPreferences`; a desktop restart against the real settings file remains the manual check. Corrupt entries are repaired only for what hydration validates (the entry shape, its id and its model); other malformed fields pass through as before.
- **Find is page-level:** it counts pages containing a match and highlights matches on the navigated page, rather than counting every occurrence across the document.
- **Drag-and-drop is wired on Home** only; the reader accepts the open-file dialog.
- **Accessibility:** keyboard reachability, Escape handling, labelled controls and focus rings are implemented; focus is not programmatically moved into the translation window and completion is not announced through an `aria-live` region.
- **Session-only persistence:** pin mode and window geometry reset on app restart by design, and no translation or selected text is ever persisted. The translation window's content size is a display preference and is persisted with the other settings, so a reader sets it once.
- No translation history, underline markers, annotations, whole-page translation, or cloud features — exactly the spec's out-of-scope list.
- Light theme only; UI languages zh-CN and en; translation targets zh-CN and en.
