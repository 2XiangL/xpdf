# 11: Card actions, failures and limits

**What to build:** The translation card supports copy, show-original toggle, stop mid-stream and retry after failure. Failures are localized and categorized (authentication, model, rate limit, provider, connection, timeout, too-long, protocol) with the appropriate action. Over-long selections are rejected before any request; cross-page selections follow the specified selection-only, first-visible-rect behavior.

**Blocked by:** 09

**Status:** ready-for-agent

- [ ] Copy copies the translation and confirms; show-original reveals the exact selected text.
- [ ] Stop cancels the request immediately and returns the card to a usable state.
- [ ] Retry re-runs the failed translation from the card.
- [ ] Auth/rate-limit/model/connection/timeout/too-long errors show distinct localized messages with the correct action.
- [ ] Selections above the character limit are rejected before any request.
- [ ] Cross-page selections translate selection text only and anchor at the first visible rect.
- [ ] Error classification and cancellation are covered by translation-service fixture tests.
