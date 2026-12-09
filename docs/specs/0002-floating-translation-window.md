# Spec — Selection action and the floating translation window

**Status:** Implemented and merged to `main` (2026-11-29) — automated and browser acceptance recorded, and the manual real-DeepSeek desktop check passed.
**Date:** 2026-11-28
**Working title:** XPDF
**Supersedes in part:** spec 0001 (AI-first PDF reader MVP) — the selection action, translation surface, pin/unpin rules, cancelled-state handling, zoom/text-layer behaviour and streaming transport.
**Extended by:** `docs/specs/0003-translation-window-font-size.md` — a reader-adjustable content size for the floating translation window. The session-only rule below still covers mode, geometry and translation content; the font-size preference is an app preference.
**Provenance:** Settled in a four-round design interview on 2026-11-28 covering the selection action, pin mode, streaming and window lifecycle. Every recommended answer was accepted; there are no open product questions outstanding.

---

## Problem Statement

I read long PDFs and translate passages as I go. The MVP makes three ordinary things harder than they should be.

First, the Translate action appears above the *start* of my selection and disappears as soon as I scroll. For a paragraph-sized selection the button is far from where I finished dragging, and reaching it means scrolling back up; for a page-sized selection it is effectively lost. The selection highlight survives the scroll, but the action does not.

Second, pressing Translate shows a window that waits, then displays the whole translation at once. I cannot tell whether the request is working, I cannot start reading early, and a slow provider looks identical to a stuck one. If I stop the request or it fails partway, whatever had already arrived is thrown away.

Third, pinning only lasts until I translate again. The moment I select the next passage, the new result opens as a fresh anchored card and my pinned panel disappears. The workflow the feature exists for — pin a translation, keep reading, translate the next passage — loses the pin every time. The unpinned result also scrolls away with the document, so a window I have positioned somewhere convenient cannot stay there while I read.

There is also a correctness defect behind the surface: changing zoom appends a new PDF.js text layer without removing the old one, leaving duplicate text spans and stale selection anchors. Selection and the action must remain trustworthy after a view change.

## Solution

Make the translation surface **one floating translation window** that keeps working across translations, and make the selection action part of the reading flow.

- **Selection action.** When a PDF text selection settles (mouse release, double-click, or keyboard extension), a Translate action appears at the selection's *end*: below the last selected line, flipped above when there is no room, clamped inside the reader viewport. It follows the selection while the reader scrolls and re-clamps to the nearest edge when the end leaves the viewport. It is dismissed only when the selection is cleared — a click that collapses it, Escape, leaving the reader, switching documents, or zooming. Scrolling never takes it away. Pressing Translate consumes the selection and opens the translation window.
- **Streaming.** Translation text arrives token by token as the provider produces it. The window shows a waiting state before the first token, a live caret while streaming, and follows the newest text unless the reader scrolls back. The desktop transport is fixed so the renderer consumes deltas as they arrive, and provider idleness is judged per token rather than against the whole request lifetime.
- **Two persistence modes on the same window.** A **transient** window floats in viewport coordinates: scrolling, zooming and resizing the app window never move or close it; clicking outside, Escape, the close control, or a new translation dismisses or replaces it. Pinning turns it into a **pinned stage**: outside clicks and Escape no longer dismiss it, it survives tab and document switches, and every later translation streams into the same window at the same position and size. Closing the pinned window ends pin mode; Unpin returns it to transient at the same place; closing the last document ends pin mode too. Pin mode and geometry are session-only.
- **Partial results survive interruption.** Stop and mid-stream failures keep the partial translation with a stopped or error status and Retry. Copy copies whatever text exists.
- **Clean view changes.** Zoom and fit-width reflow rebuild the text layer from scratch and clear the selection, so the action never points at stale geometry.

## User Stories

**Selection action**

1. As a reader, I want the Translate action to appear near the end of my selection — where I finished dragging — so that it is next to my attention instead of at the top of a long passage.
2. As a reader, I want the action to sit just below the last selected line (or above it when there is no room), so that it does not cover the text I just selected.
3. As a reader, I want the action clamped inside the reader viewport, so that it is never clipped or off-screen.
4. As a reader, I want the action to stay visible when I scroll up or down with the selection in place, so that selecting a long passage never forces me to scroll back to find the button.
5. As a reader, I want the action to follow the selection's end while I scroll and to stick to the nearest viewport edge when the end scrolls out of view, so that it remains findable without hunting.
6. As a reader, I want the action dismissed only when the selection itself is cleared (a click that collapses it, Escape, leaving the reader, switching documents, or zooming), so that scrolling and page boundaries never take it away.
7. As a reader, I want the action to cover keyboard-made selections and double-clicked words, so that any way of selecting text is translatable.
8. As a reader, I want no action for empty or non-text selections, and none for selections in UI chrome, the sidebar or the translation window, so that the interface never nags me uselessly.
9. As a reader, I want the selection and the action to disappear when I press Translate, so that the translation window becomes the focus.
10. As a reader, I want the existing keyboard shortcut to translate the current selection, so that I can keep my hands on the keyboard.
11. As a reader, I want cross-page selections to work with the same action, so that passages spanning a page break are not a special case.
12. As a reader, I want zoom and fit-width reflow to leave me with a single clean text layer and no stale selection, so that selection and the action stay trustworthy after a view change.
13. As a reader, I want the action to stay correctly placed after I resize the app window, so that it does not point at the wrong line.

**Streaming**

14. As a reader, I want the translation to appear token by token as the provider produces it, so that I can start reading before the whole passage is ready.
15. As a reader, I want a waiting state until the first token, so that I know the request has started.
16. As a reader, I want a visible caret while text is still streaming, so that I can tell streaming from complete.
17. As a reader, I want the window to keep new text in view while it grows, so that I do not have to chase the end of the translation.
18. As a reader, I want following to stop when I scroll back inside the window and resume when I return to the bottom, so that I can re-read earlier text during a stream.
19. As a reader, I want Stop to keep the partial translation with a stopped status and Retry, so that stopping to save tokens does not throw away what arrived.
20. As a reader, I want a mid-stream failure to keep the partial text with an explained error and Retry, so that a late failure does not discard most of the work.
21. As a reader, I want Copy to copy partial output, so that I can reuse what arrived even if the stream stopped early.
22. As a reader, I want provider idleness to be judged per token rather than against total translation time, so that genuinely long translations are not cut off by a false timeout.
23. As a reader, I want a new translation to abort the previous request, so that the latest action wins and I never pay for two streams.

**Transient window**

24. As a reader, I want the result to open in a floating window near the selection's end, so that it appears next to what I am reading.
25. As a reader, I want the window to remain at the same screen position while I scroll the document, so that I can read the translation while moving around the page.
26. As a reader, I want to drag the window by its header, so that I can move it out of the way.
27. As a reader, I want to resize the window, so that it fits both short and long translations.
28. As a reader, I want a new window to size itself to its growing content until I resize it, so that a one-line translation does not sit in an empty box.
29. As a reader, I want the window clamped inside the app window on drag, resize and app-window resize, so that I cannot lose it off-screen.
30. As a reader, I want clicking outside the transient window to dismiss it, so that it never blocks the page.
31. As a reader, I want Escape to dismiss the transient window, so that the keyboard has the same control.
32. As a reader, I want a transient window to survive scroll, zoom and app-window resize, so that a view change does not destroy my result.
33. As a reader, I want a transient window to close when I switch documents or leave the reader, so that a translation from one document does not float over another.
34. As a reader, I want a new translation to replace a transient window, so that windows do not accumulate.
35. As a reader, I want window-level controls (pin, close) in the header and content actions (Copy, Show original, Stop, Retry) in the footer, so that the window behaves like a window.
36. As a reader, I want the window to show the provider, model and target language, so that I know where the translation came from.

**Pinned stage**

37. As a reader, I want to pin the window, so that I can keep a translation visible while I read.
38. As a reader, I want the pinned stage to ignore outside clicks and Escape, so that I do not lose it by accident.
39. As a reader, I want the pinned stage to survive tab and document switches, so that I can consult another source without losing the translation.
40. As a reader, I want each new translation to stream into the pinned stage at the same position and size, so that pinning once keeps working for the rest of my reading session.
41. As a reader, I want the pinned stage hidden on Home and Settings and restored when I return to the reader, so that other screens stay clean without losing my result.
42. As a reader, I want closing the pinned window to end pin mode, so that a deliberate close is not silently re-armed for the next translation.
43. As a reader, I want Unpin to return the window to transient at the same position, so that I can stop keeping it without losing what I am reading.
44. As a reader, I want the pinned stage to remember the last pinned position and size for the session, so that it reopens where I put it.
45. As a reader, I want closing the last document to discard the translation and end pin mode, so that the next document starts clean.
46. As a reader, I want pin mode and window geometry to be session-only, so that nothing about my reading persists after I quit.
47. As a reader, I want to pin while the translation is still streaming, so that the live stream continues in the stage.
48. As a reader, I want at most one translation window and one pinned stage at a time, so that the screen never fills with windows.
49. As a reader, I want Retry to keep the current mode and position, so that recovering from an error does not move or unpin my window.
50. As a reader, I want closing a window mid-stream to abort the request, so that I do not pay for output I will never see.

**Cross-cutting**

51. As a reader, I want the document to remain untouched and my selected text never persisted, so that reading stays private.
52. As a reader, I want new interface strings in Simplified Chinese and English, so that the feature follows my UI language.
53. As a reader, I want the action and window controls reachable with the keyboard, so that I am not forced to the mouse.
54. As a maintainer, I want the behaviour proven by deterministic unit tests plus real-engine checks, so that regressions in selection or pinning are caught before release.

## Implementation Decisions

### Selection action

- A **selection action module** in the reader derives a source selection from a live, non-collapsed DOM selection inside the active PDF text layer: text, page, enclosing paragraph, whether it spans pages, and the end rect of the selection (the range's focus line). Empty, collapsed, non-text and chrome selections produce nothing.
- Placement is computed from the selection's **end**, not its start: the action sits 8 px below the end line's bottom-right and flips above when the space below is less than the action height plus a small margin. The result is clamped on both axes into the reader viewport. When the end scrolls out of view, the action clamps to the nearest viewport edge so it stays findable.
- A dedicated viewport-geometry resolver chooses where a new translation window opens, using the action's current on-screen position as the anchor so a window never spawns off-screen. It is separate from the action's own placement resolver, which stays about the selection.
- Lifecycle: the action is hidden while a pointer drag is in progress and shown once the drag settles (the sentinel work has completed). It updates on selection change, keyup, pointerup, scroller scroll and window resize; scroll and resize only reposition it. It is removed when the selection collapses or is cleared elsewhere, and Escape clears both the selection and the action. It must not collapse the selection when clicked.
- Keyboard selections and double-clicks are first-class: the action appears without a pointer release and can be triggered by the existing translate shortcut.
- Zoom and fit-width reflow explicitly clear the selection and the action, because the text layer is rebuilt rather than updated.

### Translation session

- A **translation session module** is the DOM-free source of truth for the translation surface. It owns: the current translation input, the per-translation status, accumulated text, error kind and detail, provider/model/target language metadata, the persistence mode (transient or pinned), the window rect, the abort controller, and the session's remembered pinned geometry.
- Components render a snapshot of the session and dispatch intents. No component owns translation lifecycle state.
- Session intents: start a translation, stop, retry, dismiss (close), pin, unpin, update the window rect, and report context changes (document switch, route change, last document closed). Every intent is safe to call in any state; a start aborts the previous request.
- The session is the only place that decides mode transitions and lifecycle dismissals; the window component decides drag/resize/auto-follow mechanics and reports geometry back.

**Per-translation statuses**

| Status | Meaning | What the user sees |
|---|---|---|
| requesting | request started, no text yet | window open, waiting indicator, Stop |
| streaming | at least one token received | growing text, caret, Stop |
| complete | stream ended normally | full translation, Copy, Show original, Pin |
| stopped | user pressed Stop | partial text, stopped notice, Retry, Copy |
| error | failure before completion | partial text if any, localized message, details, Retry; Open settings for configuration errors |

Transitions: start → requesting; first token → streaming; normal end → complete; Stop → stopped; failure → error; Retry from stopped or a retryable error → requesting (same input, same mode, same geometry). An over-long selection is a non-retryable error: Retry is not offered, and because Translate consumes the selection the reader has to select the passage again. A new start always aborts the current request and replaces the content.

**Modes and dismissal matrix**

| Event | Transient window | Pinned stage |
|---|---|---|
| Outside pointer-down | dismiss | stays |
| Escape | dismiss | stays |
| Close control | dismiss and discard | dismiss, discard, end pin mode |
| New translation | replace content | replace content in place, keep geometry |
| Scroll, zoom, app-window resize | stays, fixed on screen | stays, fixed on screen |
| Tab or document switch | dismiss | stays |
| Leave the reader (Home/Settings) | dismiss | hide, retain content |
| Return to the reader | (already gone) | show retained content |
| Last document closed | dismiss | dismiss, discard, end pin mode |
| Stop / mid-stream failure | stopped or error state, window stays | stopped or error state, stage stays |
| App restart | nothing restored | nothing restored; pin mode off |

**Window geometry**

- Windows live in viewport coordinates and are never repositioned by document scrolling.
- A transient window opens at the action's on-screen position. Until the user resizes it, its height grows with the content up to roughly half the app window and is also capped by the space below its top edge, so content growth never pushes the footer or the resize handle off-screen; past either limit it scrolls internally. Its width uses the compact default. Once resized, it keeps the explicit size across later translations that replace its content, until the window is closed.
- The pinned stage uses the session's remembered pinned geometry, defaulting to a compact panel on the right side of the window. Pinning keeps the window where it is when nothing is remembered; drag and resize update that remembered geometry while pinned, and a later pin session reopens at it. Unpin never changes geometry.
- Drag and resize clamp the window into the app window; an app-window resize re-clamps an open window. Windows never open or move off-screen. Minimum sizes keep the header and footer usable.
- Window-level controls live in the header (pin toggle, close); content actions live in the footer (Copy, Show original, Stop, Retry). The header is the drag handle; header buttons do not start a drag.

### Streaming transport

- **Renderer side.** The platform adapter starts a provider translation without waiting for the request to finish, then consumes delta, completion and error events correlated by request id as they arrive. Cancellation sends the cancel intent; abandoning a stream removes its listeners.
- **Main-process side.** The main process performs the provider HTTP request (with the stored key injected as today) and must return control immediately: it emits provider bytes as chunk events while the response is still being read, then a completion or error event. It must not buffer the whole response before the renderer sees anything, and it must honor cancellation.
- **Timeouts.** The existing translation service keeps a 30-second idle timeout per awaited token and a 120-second overall limit. With incremental consumption these become real per-token limits; the current behaviour, where the idle timeout silently caps the entire Electron request, is a defect this iteration removes.
- **Presentation.** Deltas are coalesced to animation frames before rendering so bursts paint smoothly. While streaming, the window auto-follows the newest text only while the user is at the bottom of the content; scrolling up stops following, and returning to the bottom resumes it. Stopping or failing freezes the text in place and switches to the stopped or error status rather than closing the window.
- **Single flight.** One request may be in flight globally. Start aborts the previous request; close, dismiss and supersede also abort.

### Reader text layer

- The reader rebuilds the text layer from scratch whenever the page viewport changes (zoom, fit-width reflow, or an app-window resize that changes the fit scale): the previous layer is cleared before the new one renders, then the selection sentinel is reinstalled. This removes the duplicate-span accumulation and stale anchors that exist today.
- Those viewport changes explicitly clear the selection and the action; an app-window resize that does not change the page layout re-measures the live selection and repositions the action instead. The translation window is unaffected (it is viewport-fixed).

### Platform interface change

- Stream start becomes fire-and-forget: it hands a request id and payload to the host and returns without a result. Deltas, completion and errors continue to arrive as events carrying that request id; cancellation is unchanged. Existing storage, secrets, document, model-list, connection-test and window-control operations are unchanged.

### Localization and implementation order

- New zh-CN and en strings cover stopped status, Retry after stop, pin/unpin tooltips, the window title, and transient-versus-pinned wording. No provider content is localized.
- Suggested order, each independently reviewable: (1) selection action and text-layer rebuild; (2) translation session plus floating window modes; (3) streaming transport and presentation; (4) spec/README/i18n consistency sweep.

## Testing Decisions

A good test here exercises external behaviour at a seam with deterministic inputs: given a scripted provider stream and a session context, assert what the user-observable translation surface becomes. Tests do not assert internal structure, component markup, CSS, or implementation call sequences; no snapshot tests of UI; no mocking of our own domain modules — only the AI client and the host transport are faked. Interaction that only exists in the browser engine (real drags, real selection, real scrolling, real outside clicks) is verified in a real engine rather than jsdom.

Four seams, extending the seams already established by spec 0001. No other unit seams are added.

1. **Translation session seam (primary and highest).** The session module accepts a translation input and a scripted AI client, and exposes observable surface state: status, accumulated text, error classification, mode, geometry and session lifecycle. Tests cover: waiting-to-streaming-to-complete; partial text retained on Stop and on mid-stream failure with Retry; superseding aborts the previous client call; retry keeps mode and geometry; pin/unpin transitions; pinned content replacement; pinned geometry memory; transient dismissal rules; route/document/last-document lifecycle rules; session-only reset. Prior art: the existing translation service and prompt tests.
2. **Platform transport seam.** Renderer side: a fake host proves that start returns without blocking, deltas are consumed as events arrive, cancellation is sent, and provider errors keep their classification. Main-process side: the stream loop is extracted behind an injectable HTTP fetch and event sink, and tests prove that chunk events are emitted before the request completes, that starting does not wait for the response, and that HTTP failures, empty bodies and cancellation map correctly. Protocol parsing remains covered by the existing fixture tests. Prior art: the existing Electron platform and protocol tests.
3. **Selection action seam.** A pure placement resolver decides below/flip/clamp position and visibility from the selection end rect, reader viewport, scroll offset and action size; node tests cover ordinary placement, flipping near the bottom, horizontal clamping, the clamped-edge case when the end is off-screen, and multiple-line selections. Real-engine behaviour is checked in Chrome with the existing CDP harness extended for: action appears at the selection's end after a drag, and at the range's focus line after a backward drag; the action persists and the selection highlight survives wheel scrolling; Escape and zoom clear both; Translate opens the window at the action; the window stays fixed while scrolling; outside-click dismissal for transient windows; pinned behaviour across a second translation. Prior art: the text-layer sentinel DOM tests and the existing selection CDP harness.

4. **Window geometry seam.** A pure resolver decides where a new transient window opens, how a drag or resize clamps into the app window, and how far an auto-sized window may grow. Its node tests cover the auto-height cap, the one geometry decision the real-engine harness cannot isolate; the open and clamp decisions are covered through the session seam and the real-engine harness, and pointer mechanics stay in the real-engine harness.

**Review harness (not part of the automated suite).** A real-engine CDP walkthrough in the browser build with the mock AI client covers the visual and pointer-only behaviour: drag/resize, auto-follow, auto-height clamping against the bottom edge, resized-size retention across a translation, outside-click wiring, the streaming status timeline, transient-versus-pinned states, route hiding and restoration, and the screenshot inventory for review. This matches how the selection sentinel's engine behaviour is evidenced today.

**Not automatically tested:** React layout, drag/resize pointer arithmetic, auto-follow scrolling, outside-click and Escape wiring, visual states, and localization strings. These are covered by the review harness, the review inventory and a manual desktop check.

**Acceptance evidence before merge:** the unit suite green (existing tests plus the new session, transport and placement tests); typecheck and production build; the extended Chrome selection harness green on both sample documents; the browser window/streaming walkthrough green; a desktop run against the local mock provider showing token-by-token growth and no false 30-second cap; and a manual desktop check with the real DeepSeek key covering the action while scrolling, streaming, pinning across a second translation, close/unpin and partial-stop behaviour. Spec 0001 and the project README updated so the documented behaviour matches.

**Acceptance status recorded for ticket 05 (2026-11-29).** The unit suite (98 tests across 9 files), typecheck, production build, the selection harness (32/32 on both sample documents), the window harness (32/32), the streaming harness (7/7) and the 20-state review capture are recorded in `app/README.md`; the desktop Electron + local mock-provider fast/slow evidence comes from ticket 04. A post-merge review pass on 2026-11-29 re-clamped remembered pinned geometry, moved the action's flip threshold to the spec's action-height-plus-margin rule, filtered selections that reach outside the text layers, and documented the window-geometry unit seam seeded by the earlier review-fix pass; the suite and both harnesses were re-verified. The manual real-DeepSeek desktop check passed on 2026-11-29, and `main` was fast-forwarded to the integration branch.

## Out of Scope

- Persisting pin mode, window geometry or translations across app restarts; session restore of translation surfaces.
- Translation history, back/undo between translations, multiple translation windows, multiple pinned stages, or keeping a pinned stage alongside a transient window.
- A docked or tabbed translation surface, an OS-level always-on-top window, window snapping, tiling, keyboard resizing, or multi-monitor placement rules.
- Mobile, touch, pen or narrow-window layouts; dark theme; RTL; languages beyond Simplified Chinese and English; targets beyond Chinese and English.
- Changes to prompts, provider protocols, presets, model selection, target language or context mode; streaming typewriter easing; token accounting or cost display.
- Translating on hover or selection without an explicit action; whole-page, whole-section or whole-document translation; translation caching.
- Annotations, highlights, underline markers, document modification, or any persistence of selected text.
- Reworking the existing find-in-document, thumbnails, outline, tabs or zoom features beyond the text-layer rebuild and selection clearing described here.
- A full accessibility pass beyond keyboard reachability of the new controls and the existing Escape behaviour.

## Further Notes

**Vocabulary.** *Selection action* — the Translate button shown at the end of the active PDF text selection. *Floating translation window* — the single draggable, resizable translation surface in viewport coordinates. *Transient mode* — the window's default persistence mode: dismissible by outside click, Escape, close or replacement. *Pinned stage* — the window's persistent mode: ignores outside clicks, survives tab/document switches and receives later translations at the same geometry. *Stop* — end the request but keep the partial translation. *Close* — end the request, close the window, and end pin mode when pinned. *Supersede* — replace the current translation by starting a new one.

**Why the window is viewport-fixed.** The previous surface was anchored inside the scrolled page, so it moved with the document and any repositioning the user did was undone by scrolling. Making the window a viewport-fixed window matches how the user thinks about a translation they are keeping next to the text, and it makes drag/resize meaningful. The selection action remains anchored to the text because it is about the text; the window is about the result.

**Why pin is a mode rather than a flag on one card.** The reported defect is not that a specific card is unpinned but that the *surface* loses persistence when a new translation starts. Storing the mode and geometry at the session level, and treating each new translation as new content in the same window, makes the workflow reversible: pin once, keep translating; unpin or close to leave. It also removes the hidden-state problem of a mode that survives closing the window.

**Why Stop keeps the partial translation.** Stop is a cost-control action, not a discard action: the user has usually already received useful text. Closing is the explicit discard action. Mid-stream failures follow the same principle, with an error notice explaining what happened.

**Root cause of the non-streaming behaviour.** The desktop transport registered the provider request as an awaited IPC call whose handler only returned after the whole provider response had been read, while the renderer started consuming deltas only after that call resolved. Every delta was therefore buffered and painted in one burst when the request finished. The same ordering made the service's 30-second idle timeout behave like a total request cap. Fixing the transport ordering removes both symptoms without changing the provider protocol code.

**Why zoom cancels the selection.** A PDF.js text layer is rebuilt when the viewport changes; preserving a DOM range across that rebuild is brittle and previously left duplicate layers behind. Rebuilding the layer cleanly and clearing the selection is the predictable, testable behaviour. The floating translation window is unaffected because it is not anchored to the page.

**Known risks.** Rebuilding the text layer must not regress the selection sentinel or paragraph extraction. Pointer-driven drag and resize need real-engine coverage because jsdom cannot hit-test. Frame-coalesced rendering can hide state-transition bugs unless the status timeline is observable. The Electron/mock-provider acceptance run may require a sandbox escalation on this host; if it cannot run automatically, the manual desktop check is the fallback. The local worktree lacks dependencies until they are copied from the main checkout.

**Process note.** The project still has no external issue tracker or remote; the local ticket area and the specs in the repository are the source of truth. This spec supersedes the relevant parts of spec 0001, which remains the MVP record; specs are the working contract until the feature ships.

