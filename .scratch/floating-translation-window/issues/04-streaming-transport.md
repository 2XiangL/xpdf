# 04: Stream translation deltas as they arrive

**What to build:** Desktop translation becomes visibly token-by-token. Starting a stream returns to the renderer immediately, deltas are consumed as events arrive, and provider idleness is judged per token, so a long translation with regular data is no longer cut off by the accidental 30-second total cap. Rendering coalesces deltas to animation frames; the window follows the newest text while the user is at the bottom, stops following when scrolled back, and resumes at the bottom. The stopped and failed partial states from ticket 03 now reflect live streams. Protocol parsing and prompt behaviour are unchanged.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] On desktop, translating shows a waiting state and then text appears progressively, not in one burst, with the caret and Stop and Copy available while streaming.
- [ ] Stream start does not block on the response; deltas are consumed as events arrive; a slow provider shows partial text; regular data keeps a translation alive beyond 30 seconds.
- [ ] Rendering is frame-coalesced; the window follows new text at the bottom, stops following when the user scrolls back, and resumes when back at the bottom.
- [ ] Stop and mid-stream failure freeze partial text with the stopped or error status and Retry on live streams; closing or superseding aborts cleanly without leaking listeners.
- [ ] The main-process stream loop is unit-tested with a fake fetch: chunks emitted before completion, start non-blocking, HTTP failures, empty body and cancellation.
- [ ] The renderer platform adapter is unit-tested with a fake bridge: event-driven delta consumption, cancellation and error classification.
- [ ] A real-engine status-timeline check shows requesting → streaming → complete, and a desktop run against the local mock provider shows token-by-token growth with no false 30-second cap.
- [ ] Typecheck and production build pass; protocol fixtures and existing tests stay green.
