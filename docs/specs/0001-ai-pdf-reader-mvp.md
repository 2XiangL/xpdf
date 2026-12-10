# Spec — AI-first PDF reader with select-to-translate (MVP)

**Status:** Shipped (MVP). Revised by `docs/specs/0002-floating-translation-window.md` — selection action, translation surface, pin mode, stopped-state behaviour, zoom handling and streaming transport. Sections below marked *superseded* are kept for history.
**Date:** 2026-11-27
**Working title:** XPDF
**Reference:** `docs/reference/UPDF-SPEC.md` (inspiration for the reader shell; not a compatibility target)
**Provenance:** Settled in a four-round design interview. Decisions Q1–Q28 from that interview are embodied below; there are no open product questions outstanding.

---

## Problem Statement

I read PDFs in a second language — papers, standards, reports. When I hit a passage I only half-understand, every option I have is bad:

- Copy the text into a browser tab with ChatGPT. I lose the document, the surrounding paragraph, and the flow of reading.
- Use a PDF app's bundled "AI translation". It only works with that vendor's endpoint, consumes their quota, and I cannot point it at the provider I already pay for.
- Keep a separate translation tool open and re-select text constantly. Same context problem, twice the friction.

What I want is the obvious thing: stay in the PDF, select a passage, and get the translation immediately — next to where I am reading — using **my** AI provider, **my** key, at **my** cost. I want to point the app at DeepSeek today and OpenAI, Anthropic, an OpenAI-compatible gateway, or a local model tomorrow, without reinstalling or waiting for a vendor to add support. And I never want the app to upload or rewrite my document: translation happens on demand, for the text I select.

UPDF is the reference for how a serious desktop PDF reader is organized — home screen, tabs, sidebars, dense chrome — but I do not need a UPDF clone. The MVP must do two things well: let me configure any common AI API, and translate selected text into a floating result surface.

## Solution

A desktop PDF reader (Electron at MVP completion) whose interface is a clean, dense reader shell:

- **Home** shows recent documents, a "continue reading" entry, whether AI is configured, and a way to open a file.
- **Reader** opens documents in tabs, with continuous scrolling, zoom, page navigation, a thumbnails/outline sidebar, and find-in-document. Text is selectable.
- Selecting text raises a one-action Translate button near the end of the selection; it stays available while the selection exists. Choosing **Translate** streams a translation from the active AI profile into a floating, draggable window that stays put while I scroll. Pinning turns that window into a persistent stage: later translations stream into the same window, and outside clicks no longer dismiss it. Windows can be copied from, expanded to show the original, stopped, retried, resized and moved.
- **Settings** manages named AI profiles — OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, and any OpenAI-compatible endpoint, with presets (DeepSeek first) that fill in protocol and base URL, plus a model, custom instructions, model-list fetching, and a connection test. Settings also carry the default profile, target language (Simplified Chinese or English), and translation context mode (paragraph or selection only). The UI runs in Simplified Chinese by default, English optionally.
- Nothing about the document is modified. Nothing is sent anywhere except on an explicit translate, model-fetch, or connection-test request. Only the selected text, an optional surrounding paragraph, and the document title leave the machine.

The MVP is delivered in two phases, described under Implementation Decisions: a browser-rendered, fully mocked UI for design review, then the Electron shell and real provider calls around the same renderer.

## User Stories

**Opening, home, workspace**

1. As a reader, I want to open a PDF from a file dialog, so that I can read a document I already have.
2. As a reader, I want to drag a PDF onto the window to open it, so that opening a document takes no menu hunting.
3. As a reader, I want to see recent documents on Home, so that resuming yesterday's reading takes one click.
4. As a reader, I want a "continue reading" entry that reopens the last document at the page I left, so that I don't lose my place.
5. As a reader, I want recent documents to survive app restarts, so that my workspace feels continuous.
6. As a reader, I want non-PDF files rejected with a clear message, so that I understand what the app supports.
7. As a reader, I want the app to open on Home when nothing is open, so that there is always a starting point.
8. As a reader, I want to open several documents in tabs, so that I can consult one source while reading another.
9. As a reader, I want tabs to show document titles and be closeable, so that I can manage what is open.
10. As a reader, I want each tab to remember its page position, so that switching tabs doesn't lose my place.
11. As a first-time user, I want an empty state that explains "select text → translate" and how to open a file, so that the product explains itself.

**Reading**

12. As a reader, I want continuous vertical scrolling with fit-width as the default, so that reading feels natural.
13. As a reader, I want zoom in, zoom out, fit width, fit page, actual size and a percentage readout, so that I can inspect small text and diagrams.
14. As a reader, I want page navigation by input, previous/next buttons and keyboard, so that I can move through long documents quickly.
15. As a reader, I want a thumbnail sidebar, so that I can find a page visually.
16. As a reader, I want an outline/TOC sidebar when the document has one, so that I can jump to sections.
17. As a reader, I want find-in-document with match highlighting, match count and next/previous, so that I can locate a term.
18. As a reader, I want the toolbar to expose only reading actions, so that the MVP doesn't promise editing features it doesn't have.
19. As a reader, I want pages rendered lazily and cached, so that a 500-page document stays responsive.
20. As a reader, I want my scroll position preserved while the tab stays open, so that incidental re-renders don't move me.

**Selecting and translating**

21. As a reader, I want a Translate action to appear at the end of the text I select, so that translation is one click away.
22. As a reader, I want a keyboard shortcut to translate the current selection, so that I can read and translate without the mouse.
23. As a reader, I want no Translate action for empty or non-text selections, so that the interface never nags me uselessly.
24. As a reader, I want the translation to stream into a floating window that stays put while I scroll, so that I keep my reading position and context.
25. As a reader, I want to stop a translation mid-stream, so that I don't spend tokens on the wrong passage.
26. As a reader, I want the window to show which provider, model and target language produced the translation, so that I can tell where output came from.
27. As a reader, I want to copy the translation, so that I can reuse it elsewhere.
28. As a reader, I want a "show original" toggle, so that I can verify the translation against the exact source text.
29. As a reader, I want to retry after an error, so that a transient failure doesn't force me to reselect the passage.
30. As a reader, I want the window to dismiss on click-away or Escape when it is transient, so that it never blocks the page.
31. As a reader, I want to pin the window into a persistent stage, so that I can keep a translation visible while scrolling, changing pages or switching tabs.
32. As a reader, I want only one translation window at a time, with later translations reusing a pinned stage, so that the screen does not fill with windows.
33. As a reader, I want selecting a new passage while a translation is open to cancel the old request and translate the new selection, so that the latest action always wins.
34. As a reader, I want an unconfigured app to show a clear "configure an AI provider" message with a link to settings, so that I know exactly how to fix it.
35. As a reader, I want authentication, rate-limit, model-not-found, connection and timeout errors explained in the window with the right recovery action, so that I can tell a typo from an outage.
36. As a reader, I want an over-long selection rejected with a clear limit message, so that I understand why translation didn't start.
37. As a reader, I want a selection that spans pages to be handled predictably, so that I don't get a broken window.
38. As a reader, I want a "selection only, no surrounding paragraph" context mode, so that I control what leaves my machine for confidential documents.
39. As a reader, I want the configured target language respected and reflected, so that I can switch between Chinese and English output.
40. As a reader, I want per-profile custom instructions honored, so that I can keep technical terms in English or set a tone.
41. As a reader, I want translations to never modify the PDF, so that the document is untouched by reading it.

**AI configuration**

42. As a user, I want to create named AI profiles, so that I can keep e.g. DeepSeek, OpenAI and a local model side by side.
43. As a user, I want provider presets (DeepSeek, OpenAI, Anthropic, Qwen, Kimi, Zhipu GLM, Gemini-via-OpenAI-compatible, OpenRouter, Ollama, LM Studio) that fill in protocol and base URL, so that setup is fast and typo-free.
44. As a user, I want to choose the wire protocol independently of the preset (Chat Completions, Responses, Anthropic Messages), so that gateways emulating a different API still work.
45. As a user, I want a custom OpenAI-compatible mode with a base URL and model name, so that providers not on the list still work.
46. As a user, I want to type a model name by hand, so that I am never blocked when a provider's model list is unavailable.
47. As a user, I want to fetch the provider's model list, so that I can pick a valid model instead of guessing.
48. As a user, I want a Test Connection button with clear success/failure and latency, so that I can verify a profile before relying on it.
49. As a user, I want the API key field to be write-only and masked after saving, so that it doesn't leak to onlookers or screenshots.
50. As a user, I want API keys stored with OS-level protection, so that a stolen settings file doesn't expose them.
51. As a user, I want per-profile custom instructions, so that translation style and terminology are predictable.
52. As a user, I want to choose the active/default profile, so that Translate always knows what to use.
53. As a user, I want to set the default target language, so that translation works without per-translation configuration.
54. As a user, I want to set the translation context mode, so that I can choose quality over privacy or vice versa.
55. As a user, I want to switch the UI language between Simplified Chinese and English, so that I can read the app in my language.
56. As a user, I want settings to persist between launches, so that I configure once.
57. As a user, I want an About screen with version and provider surface, so that I can report issues accurately.

**Privacy, trust, review**

58. As a user, I want no network requests except explicit translate, model-fetch or connection-test actions, so that merely reading a document leaks nothing.
59. As a user, I want no telemetry and no cloud sync, so that my reading and translation usage stays local.
60. As a reviewer, I want deterministic mock translations and a way to force success, slow, auth-error and rate-limit states, so that every UI state can be reviewed reproducibly.
61. As a reviewer, I want the UI to run in a browser before Electron exists, so that design review does not require packaging.

## Implementation Decisions

### Delivery phases

The MVP ships in two phases; the renderer is written once.

- **Phase 1 — UI review build.** Browser-only Vite application. Real PDF rendering via PDF.js, deterministic mocked AI. No network calls, no real keys, no Electron. All MVP screens and edge states are clickable. Reviewed via a dev-server URL plus screenshots of every surface and state.
- **Phase 2 — MVP completion.** The same renderer wrapped in an Electron shell. Provider calls move into the main process; keys move into OS secure storage; the platform adapter gains its Electron implementation. Acceptance is an end-to-end translation against a real DeepSeek endpoint using a key entered through the settings UI.

### Shell and navigation

- Home is the default route when no document is open; opening a document creates a tab in the Reader route.
- Home content: "continue reading" card, recent documents (with thumbnail, title, last page, last-opened time), open-file action and drop target, AI status card (configured provider + target language, or a setup call to action), settings entry.
- Tabs: title, page position, close affordance; no unsaved state (documents are read-only). Recents and per-tab page position persist in settings; translation data never persists.
- The phase-1 mock renders inside fake desktop window chrome at roughly 1280×800, with a 1200×760 minimum, so review reflects a desktop app. Phase 2 uses a frameless custom title bar that matches the approved mock; window controls go through IPC.

### Reader

- PDF.js renders pages to canvas; the text layer is always on so selection is real.
- Default layout: continuous vertical scroll, fit width. Zoom range 50%–400% plus fit width / fit page / actual size.
- Page navigation: current-page input, previous/next, keyboard page movement.
- Sidebar tabs: Thumbnails, Outline (hidden when the PDF has no outline). No comments/annotations sidebar — those features don't exist in the MVP.
- Find-in-document uses PDF.js's find support: highlight all matches, match count, next/previous, Escape to clear.
- Page rendering is lazy with an LRU cache of rendered bitmaps; scroll position is preserved per tab.
- Read-only: no editing, no annotations, no PDF writing, no forms, no print.

### Selection and translation interaction

- A selection produces a selection action with one action (Translate) plus the existing keyboard shortcut. The action is suppressed for empty selections and selections without text.
- The Translate action anchors at the selection's *end*, below the last selected line and flipped above when there is no room, clamped to the reader viewport. It stays visible while the selection exists — including during scrolling — and is dismissed only when the selection is cleared, or after Translate consumes it.
- Triggering translate builds a translation input from: the selected text, the enclosing paragraph as context (in paragraph mode, and only for general-purpose profiles), the document title, the active profile, the target language, and the profile's custom instructions.
- One translation request may be in flight globally. A new selection aborts the previous request and replaces the window or its content.
- The translation opens as a floating window in viewport coordinates, near the selection's end and clamped to the app window; scrolling never moves it. The window has two persistence modes, transient and pinned (see 0002).
- The window shows: the translation (streaming with a caret), a footer with the content actions Copy, Show original, Retry (stopped and retryable error states) and Stop (requesting and streaming), and header controls Pin/Unpin and Close; the provider/model label and target language sit in the header.
- "Show original" expands the exact selected source text inside the window; default is off (translation only).
- Pinning turns the window into a persistent stage inside the app window: draggable and resizable, remembering position and size for the session, surviving scrolling, page changes, tab switches, document switches and closing the source tab. New translations stream into the same stage at the same geometry. One translation window exists at a time.
- Unpinning returns the window to transient mode at the same position and size; it no longer depends on the source selection being visible. Closing the pinned window ends pin mode.
- Click-away and Escape dismiss a transient window only; they never dismiss a pinned stage.
- Cross-page selections are allowed but use selection text only: no paragraph context is sent, and the action and window position come from the selection's end.
- No underline markers, no highlights, no annotations, and no translation history exist in the MVP. When the window closes, that translation is gone. The pinned stage is the only persistent surface, and only for the session.
- Copy copies the translation text and shows a toast confirmation.
- The selection action and translation window never appear for selections in UI chrome, sidebar, or settings.

### Translation window states

*Superseded by 0002.* One floating translation window exists at a time in one of two persistence modes: transient (dismissible by outside click, Escape, close or replacement) and pinned (ignores outside click and Escape, survives tab/document switches, receives later translations). Per-translation states:

| State | Entered when | What the user sees | Exits |
|---|---|---|---|
| hidden | no active translation | nothing | translate → requesting |
| requesting | translate triggered, no bytes yet | window open, waiting indicator, Stop | first delta → streaming; stop → stopped; error → error; close → hidden |
| streaming | deltas arriving | growing text, caret, Stop | completion → complete; stop → stopped; error → error; close → hidden |
| complete | stream ended | full translation, Copy, Show original, Pin | new translation → requesting; dismiss/close as the mode allows |
| error | provider/network/limit failure, partial text retained | localized message, details, partial text, Retry, Open settings when config-related | Retry → requesting; close as the mode allows |
| stopped | user pressed Stop, partial text retained | partial text, stopped notice, Retry, Copy | Retry → requesting; close as the mode allows |

- Requesting, streaming, complete, stopped and error all render the same content container, so pinning mid-stream keeps the live stream and stopping or failing keeps the partial text in place.
- Starting a new translation while one is active aborts the old request; no confirmation.
- Closing the last document discards the translation and ends pin mode; quitting the app resets everything (translations and pin state are session-only).

### AI profiles, providers and protocols

A profile is the unit of configuration: display name, preset, protocol, base URL, API key, model, model kind, custom instructions, timestamps, and a default flag chosen at the settings level.

The model kind is **general-purpose** or **translation-only**. The editor pre-fills a new profile's kind from the model id (Hunyuan-MT, Qwen-MT, NLLB, M2M100, OPUS-MT, MADLAD, SeamlessM4T, ALMA, Tower, TranslateGemma and similar families are recognised) and the user can override it; a stored choice always wins — editing a saved profile's model, or letting the model picker auto-fill a fetched model, never silently reclassifies it — and profiles saved before the field existed are classified on load. A translation-only profile never sends the surrounding paragraph (see Prompt and input contract): those models translate any related passage in the request, system message included, and returned the paragraph instead of the selection.

Supported protocols:

- **OpenAI Chat Completions** — POST chat-completions endpoint, streamed server-sent events, content deltas under choices.
- **OpenAI Responses** — POST responses endpoint, streamed events, text deltas under response output-text events.
- **Anthropic Messages** — POST messages endpoint, `x-api-key` and version headers, streamed content-block deltas with text.

Any profile can use the OpenAI-compatible mode: the Chat Completions protocol with a custom base URL, which covers DeepSeek, Qwen/DashScope, Moonshot Kimi, Zhipu GLM, OpenRouter, Ollama, LM Studio, Gemini's OpenAI-compatible endpoint, and most gateways.

Presets (ordered, DeepSeek first for the first live test) pre-fill protocol and base URL and suggest a model name: DeepSeek, OpenAI (Chat Completions), OpenAI (Responses), Anthropic, Google Gemini (OpenAI-compatible), Qwen/DashScope, Moonshot Kimi, Zhipu GLM, OpenRouter, Ollama, LM Studio, Custom OpenAI-compatible. A preset is only a starting point: every field remains editable and the protocol is independent of the preset.

Settings-level defaults: active profile, target language (Simplified Chinese or English), context mode (paragraph or selection only). No temperature, token limits, proxy, custom headers, or advanced sampling controls in the MVP; those are set internally to translation-safe defaults. Per-profile custom instructions are supported and appended to the system prompt.

API keys: write-only in the UI. After saving, the field shows a masked hint (last four characters). Phase 1 accepts any value, keeps it in session storage only (reload-safe, tab-close-lossy) and never persists it; phase 2 stores keys encrypted with the OS credential store and the renderer never receives them back after saving.

Model list fetching is an explicit action: OpenAI-compatible and Anthropic profiles expose a picker populated from the provider's model endpoint; failures degrade silently to manual entry. Test Connection is an explicit action that performs a minimal translation request and reports success with first-token latency, or the mapped error.

### Prompt and input contract

- The system prompt establishes: translate into the configured target language; output only the translation with paragraph breaks preserved; no explanations, notes, prefixes or quotation marks; if the text is already in the target language, return it unchanged; then the profile's custom instructions verbatim. The same system message then carries the background that may inform the translation but must never be translated: the document title always, and the surrounding paragraph when context mode is paragraph **and the profile's model kind is general-purpose**, each clearly labelled as background only.
- The user message contains only the selected text. Background stays out of the user message because translation-specialised models (for example Hunyuan-MT) translate the entire user message and ignore "context only, do not translate" labels in it — with the title and paragraph there, paragraph mode returned the context alongside the translation. (Revised 2026-12-10; the labels and the title were previously part of the user message.)
- A translation-only profile never sends the surrounding paragraph, even in paragraph mode: a live SiliconFlow `tencent/Hunyuan-MT-7B` check showed it translates any related passage in the request, system message included, so the paragraph came back translated instead of the selection. The document title stays in the system message and was not translated in that check. Paragraph mode for such a profile therefore sends no paragraph at the provider; the title remains as background only. (Added 2026-12-10.)
- No conversation history is sent; each translation is a single request. No document-level or page-level context is ever sent in the MVP.
- Cross-page selections send selection text only, with no paragraph context.
- The request is non-interactive and non-streamed only where a provider requires otherwise; the transport contract is streaming-first.

### Limits

- Selection: 4,000 characters. Longer selections fail fast with a localized limit message and no request.
- Context paragraph: 2,000 characters (truncated at a sentence boundary).
- Idle timeout: 30 seconds without data; overall request timeout: 120 seconds.
- Model-list fetch: 15 seconds. Connection test: 20 seconds.
- One in-flight translation globally; one translation window with at most one pinned stage.
- No automatic retries (cost control); the user retries explicitly.

### Errors

Every failure maps to a user-facing category with a stable message and a recovery action:

- **Not configured** — no active profile, no key, or no model: message + Open settings.
- **Authentication** — 401/403: invalid key or insufficient permission: Open settings.
- **Model unavailable** — 404/400 model errors: message + Open settings.
- **Rate limited** — 429: message + Retry.
- **Provider error** — 5xx: message + Retry.
- **Connection** — network failure or timeout: message + Retry.
- **Payload/limit** — 413 or request too large: message, no retry.
- **Protocol** — unparseable stream or empty response: message + Retry.
- **Cancelled** — a superseded selection or a closed window: silent, no window error state. A user-initiated Stop is not an error: it keeps the partial text with a stopped status and Retry.

Provider error text is shown in a collapsible details area (truncated), not translated.

### Security and secrets

- The renderer never holds a saved key in phase 2; translate, test and model-fetch requests are executed in the main process using keys read from secure storage.
- API base URLs must be https, with an explicit localhost exception for local model servers.
- Electron configuration: context isolation on, Node integration off, sandboxed renderer, restrictive CSP, no remote content loaded beyond the app itself. PDFs are parsed locally by PDF.js.
- No telemetry, analytics, crash reporting, cloud sync, or auto-update in the MVP.
- Network traffic occurs only on explicit translate / model-fetch / connection-test actions.

### Platform seam and Electron architecture

The renderer talks to the host only through one platform adapter:

- **open/pick PDF** — phase 1 uses the browser file picker and drag-and-drop; phase 2 uses the native dialog plus dropped-file paths.
- **settings and recents storage** — phase 1 browser storage; phase 2 a JSON store in the user data directory.
- **secrets** — phase 1 session-only mock; phase 2 OS credential protection through the main process.
- **transport** — phase 1 fixture-driven mock transport; phase 2 an IPC-backed event transport: stream start is fire-and-forget, the main process performs the HTTP request and emits chunk/done/error events keyed by request id while it reads, and cancellation is exact.
- **window controls** — no-ops in phase 1; frameless-window controls in phase 2.

Provider protocol logic (request mapping and stream parsing) lives above the transport and is environment-agnostic, so both phases share it.

Electron IPC surface is intentionally narrow: stream start (fire-and-forget, so deltas reach the renderer as they arrive), stream events (delta, done, error), cancel, test connection, list models, settings read/write, open document dialog, window controls. Request ids correlate streams so cancellation is exact.

### Persistence

- Persisted in phase 2: settings (profiles without keys, active profile, target language, context mode, UI language), recents (file path, display title, last page, last-opened timestamp), window geometry.
- Not persisted, ever: selected text, translations, pinned stages, request metadata, provider responses.
- Phase 1 mirrors settings and recents in browser storage so review survives reloads; mock API keys live in session storage only.
- Storage schema carries a version field for future migration.

### Localization and visual language

- UI strings exist in Simplified Chinese (default) and English. Translation target language is a separate setting and does not follow the UI language automatically; changing the UI language never changes the target language.
- Provider content (model names, error text, translations) is never localized.
- Visual language: modern clean desktop with UPDF's information architecture and density but an original treatment — neutral gray surfaces, a single blue accent, 8px spacing grid, compact 32–36px toolbars, hairline borders, restrained shadows. Light theme only in the MVP; colors are expressed as design tokens so a dark theme can be added later without restructuring.
- Icons: one consistent line-icon set.
- Typography: system UI font stack for chrome; PDF content rendered as authored.

### Accessibility

- Translate is reachable by keyboard from the selection; the translation window is non-modal, labelled, and dismissible with Escape when transient.
- Focus is not programmatically moved into the translation window; keyboard users reach its controls with Tab, and Escape or Close dismisses a transient window.
- Streaming text is not announced token-by-token, and status changes are not announced through an `aria-live` region in this iteration.
- All actions are keyboard-reachable with visible focus. Contrast meets AA against the light theme.

### Module map (responsibilities, not paths)

- **shell** — routes (Home, Reader, Settings), tab strip, window chrome, global toasts.
- **reader** — PDF document loading, page rendering, text layer, thumbnails, outline, find, zoom/scroll state.
- **selection** — extracts text, page, rects and the enclosing paragraph from PDF.js text items; places the Translate action at the selection's end; decides cross-page behavior.
- **translation** — builds translation input, runs the request through the active provider and transport, aggregates streamed deltas, maps errors, and owns the session (status, text, mode, geometry and lifecycle) behind the floating window.
- **providers** — presets, protocol request mapping, stream parsing, model-list capability, error classification.
- **settings** — profile CRUD and validation, defaults (active profile, target language, context mode), persistence through the platform.
- **platform** — the single host boundary described above, with a browser implementation (phase 1) and an Electron implementation (phase 2).
- **i18n** — message catalogs (Chinese default, English), locale-aware formatting.
- **mock** — bundled sample documents, fixture SSE streams, canned model lists, demo state control (success, slow, auth error, rate limit).

### Mock mode (phase 1)

- Bundled sample PDFs: two or three documents with selectable text, at least one English and one Chinese, including a long document to exercise lazy rendering and a document with an outline.
- The mock transport replays recorded SSE fixtures through the real protocol parsers, with configurable chunking, so the same code path that will run live is exercised in review.
- A phase-1-only demo control (in Settings or a dev panel) forces: normal stream, slow stream, auth error, rate limit, network error, empty response.
- Mock model lists per preset; mock connection test with latency.
- No network calls of any kind in phase 1.

### Review artifact and acceptance

- Review inventory: Home (populated and empty), Reader (single and multiple tabs, sidebar tabs, find, long document), the selection action at the selection's end and after scrolling, the floating window in requesting, streaming, stopped, complete, error, transient, pinned, pinned-reused-by-a-second-translation, unpinned and closed states, hidden on Home and Settings and restored on returning to the reader, Settings (AI profile list, add/edit with presets, model picker, test connection; General: language, target language, context mode; About), plus edge states (no provider configured, over-long selection, cross-page selection, no outline).
- Delivery for review: a running dev server URL plus screenshots of each inventory item and state.
- Phase 2 acceptance: with a real DeepSeek key entered in Settings, selecting text in a real PDF and pressing Translate streams an accurate Chinese or English translation token by token into the floating window, with cancellation, partial-stop retention, error recovery and pinning across a second translation, and the selection action surviving scrolling (see 0002).

## Testing Decisions

A good test here exercises **external behavior at a seam** with deterministic inputs: given a profile, a selection and a scripted provider response, assert what the user-observable stream and error classification become. Tests do not assert internal structure, component markup, CSS, or implementation call sequences; no snapshot tests of UI; no mocking of our own modules — only the transport is faked. The single exception is seam 3 below, where the DOM contract *is* the behaviour under test: a browser-engine quirk in caret resolution cannot be observed through any other interface.

Three seams, proposed and agreed before implementation; 0002 extends the translation and platform seams and adds the translation-session, selection-action and window-geometry seams, and adds a real-engine review harness. See 0002 for the current seam definitions.

1. **Translation seam (primary and highest).** The translation service accepts a profile, settings, document title and selection information, and produces a stream of translation events (delta, complete, error-cancelled). Below it sits a transport abstraction that yields decoded provider bytes. Tests drive the service with a fake transport replaying fixture SSE streams, covering: request mapping for each protocol, prompt content for paragraph vs selection-only context (including that the user message carries the selection alone and the title and paragraph ride in the system message), delta accumulation, arbitrary chunk boundaries (including events split across chunks), cancellation, empty responses, and each error category. Selection-to-paragraph extraction is covered through this seam by feeding fixture text items, since it determines what is sent.

2. **Platform contract seam.** A behavioral contract suite runs against any platform implementation: settings and recents round-trip and version, open-document returns bytes and a display title, secrets are write-only (never readable back), transport starts/streams/cancels. Phase 1's browser implementation must pass it; phase 2's Electron implementation must pass the same suite unchanged. This is what makes the phase-1 review build a genuine rehearsal rather than a throwaway.

3. **Text-layer selection sentinel seam.** `src/pdf/textLayerSelection.ts` installs the `endOfContent` sentinel that stops a drag selection from resolving to the text layer's block end (the defect where sliding past the end of a line selected the rest of the page). Its unit tests cover the DOM contract only: one sentinel per layer, the layer marked while a drag runs inside it, the sentinel reset when the drag ends — including a release outside the window — isolation between layers, and the legacy Chromium (< 148) caret-parking branch. Engine behaviour is explicitly out of scope there; the gestures themselves are checked in a real browser by `tools/selection-check.mjs` (16 scenarios per sample document: drag past a line end and back, drag into a lower line's margin, empty-page click clears the selection, cross-page drag, plus twelve selection-action scenarios covering placement, the backward-drag focus line, scroll persistence, Escape, zoom rebuild, double-click, keyboard selection, translate consumption and ignoring a scripted selection that reaches into the translation window), which is a review tool and not part of `pnpm test`.

Modules tested: translation service, prompt and protocol adapters (seam 1); platform implementations, including the renderer stream adapter and the main-process stream loop with a fake fetch (seam 2); the text-layer selection sentinel's DOM contract (seam 3); plus the DOM-free translation session, the selection-action placement resolver and the floating-window geometry resolver as 0002's session, selection and geometry seams, and the profile model-kind classifier/editor decision and the settings-hydration load path (both added 2026-12-10, described below). **pdf.js factory assets (added 2026-12-04):** `src/pdf/pdfjsAssets.ts` resolves the `pdfjs/wasm/` directory pdf.js needs for JBIG2 and JPEG 2000 images — without `wasmUrl` pdf.js silently skips those images and whole pages render blank on a scanned book — and `tests/pdfjs-assets.test.ts` pins the dev, packaged `xpdf://` and subpath cases; `tools/scan-check.mjs` renders known image pages of the scanned reference PDF in a real engine. Not automatically tested: React components, layout, page rendering, real drag gestures in the browser, visual states — these are covered by the review inventory and the real-engine harnesses (`tools/selection-check.mjs`, `tools/translation-window-check.mjs`, `tools/streaming-check.mjs`, `tools/scan-check.mjs`).

**Prompt placement (revised 2026-12-10).** A live SiliconFlow `tencent/Hunyuan-MT-7B` check showed paragraph mode returning a translation of the paragraph context and document title instead of the selected text: a translation-specialised model translates the whole user message and ignores "context only" labels inside it. The title and paragraph now ride in the system message as labelled background, and the user message carries the selection alone; `tests/translation-service.test.ts` pins that placement. The same live request through `buildTranslationMessages`, the OpenAI-chat request mapping and the streaming parser returned only the selection's translation for a synthetic repro, and selection-only mode was unchanged. That check did not cover the reported page-1 paragraph-prefix selection, which still returned the whole paragraph and led to the model-kind follow-up below.

**Model kind (added 2026-12-10).** Follow-up live checks showed the system-message background is not safe for translation-only models either: with a related paragraph present, `tencent/Hunyuan-MT-7B` returned the translated paragraph instead of the selection (or instead of the paragraph plus selection), whatever the prompt shape — system, user message, chat history, XML tags or extra warnings all leaked. Its model card documents a plain "translate this segment" prompt with no context role. `src/providers/modelKind.ts` therefore classifies the model id and `resolveModelKind` upgrades profiles saved before the field existed; `tests/model-kind.test.ts` pins the families (including bare `Tower-7B` and TranslateGemma), the general-model negatives, the rule that a stored choice wins, and the editor decision — a new profile's kind follows the model id until the user picks one, while an existing profile starts from its stored kind and keeps it through later model edits. The model picker's fetched-model auto-pick is wired through that same decision, so it cannot silently reclassify a saved profile; `pnpm capture:ui` records the editor prefill and a picked kind surviving a model edit. `tests/translation-service.test.ts` pins that a translation-only profile in paragraph mode sends the title but not the paragraph. The live request with that profile sent no paragraph and returned only the selection translation (99–101 characters for the reported paragraph-prefix selection, no context markers).

**Settings hydration seam (added 2026-12-10).** Loading persisted preferences is its own behavioural seam: `src/settings/store.ts` normalizes whatever the platform's versioned storage returns before it reaches the app. Profiles saved before the model kind existed are classified from their model id and a stored kind wins over the classifier; malformed entries never abort startup — null or non-object entries and entries without a usable id are dropped, and a model of the wrong type is repaired to the empty id, while other fields pass through as before. `loadPreferences` runs during startup unguarded, so it must not throw. `tests/settings-hydration.test.ts` drives `loadPreferences()` over the browser platform's storage and asserts the resulting profile state; what only a real desktop run can prove is the restart against the actual settings file.

Prior art: none — this is a greenfield codebase with no test conventions yet. Vitest is the runner; fixtures are sanitized, hand-authored SSE transcripts per protocol. The contract-suite pattern for the platform seam is the only structural convention worth establishing now.

Manual verification for phase 2: a smoke test against a real DeepSeek profile (user-supplied key entered in the UI, never committed), verifying the selection action while scrolling, token-by-token streaming, cancel and partial retention, error recovery, close/unpin, and pin surviving a second translation within the session (see 0002). The floating-window iteration's manual real-DeepSeek check remains the user's post-integration merge gate.

## Out of Scope

- Whole-page, whole-section, or whole-document translation; bilingual layout modes.
- AI chat, summarize, explain, rewrite, semantic search, mind maps, auto-bookmarks, AI page organization.
- Annotations, highlights, underline markers, comments, text/image editing, forms, signatures, redaction, printing, OCR, conversion, page organization, compare, scanning, portfolios, fapiao.
- Translation history, markers, persistence of any translation or selected text; search/export of translations.
- Cloud storage, accounts, sync, sharing, subscriptions, licensing, payments.
- A separate always-on-top OS window for translations (post-MVP; the in-app floating window with a pinned stage is the MVP surface).
- Multi-window support, session restore of documents beyond recents, auto-update.
- Dark theme, UI languages beyond Simplified Chinese and English, translation targets beyond Chinese and English.
- Mobile/narrow-window layouts, touch interaction.
- Proxy configuration, custom HTTP headers, temperature/token/sampling controls, function calling, image input, model-side tools.
- Telemetry, analytics, crash reporting.
- Any PDF write path: the document is never modified.

## Further Notes

**Vocabulary.** *Profile* — one named AI endpoint configuration. *Preset* — a starting point that fills protocol and base URL for a known provider. *Protocol* — the wire format (Chat Completions, Responses, Anthropic Messages). *Context mode* — whether the enclosing paragraph may be sent alongside the selection (paragraph mode; general-purpose profiles only). *Selection action* — the Translate button shown at the end of the active PDF selection. *Floating translation window* — the single draggable, resizable translation surface in viewport coordinates. *Transient mode* and *pinned stage* — the window's two persistence modes. *Selection* — the text and geometry the user highlighted.

**Why two phases.** The design is the risky part; the network is comparatively mechanical. Phase 1 makes every UI decision reviewable with zero keys and zero network, and forces the platform seam to exist before Electron can hide it. Phase 2 then swaps implementations rather than inventing architecture.

**Why the translation window is not an OS window.** An in-app floating window covers the actual need (keep a translation visible next to the text) with a fraction of the complexity (no cross-window state, focus, or positioning rules). The window is a self-contained component, so promoting the pinned stage to a real always-on-top window later is additive.

**Known risks.**
- PDF.js selection geometry under zoom/rotation and cross-page selections; anchor placement must be tested with real documents.
- Paragraph extraction from text items is heuristic; it only affects context quality, never correctness of the translated selection.
- Provider quirks: Responses event names, Anthropic's required max-tokens and version headers, SSE keep-alives and events split across chunks — all covered by fixtures.
- Cancellation must be honored end to end, or users pay for abandoned requests.
- Keys and secrets: phase 2 must keep keys out of the renderer, the settings file and logs.
- The mock demo control must not leak into the production build.

**Process note.** The project has no external issue tracker, remote, triage labels or tracker configuration. Specs in `docs/specs/` plus the local ticket area are the working source of truth; this document remains the MVP record and its successor 0002 is the current contract for the selection action, translation surface and streaming transport.

**Reference.** The reverse-engineered UPDF specification informs the reader shell's information architecture (Home, tabs, sidebar tools, settings categories) and the shape of the AI surfaces. It is not a compatibility target; we deliberately diverge on persistence (no history), annotations (none), and translation surface (in-app floating window with a pinned stage).
