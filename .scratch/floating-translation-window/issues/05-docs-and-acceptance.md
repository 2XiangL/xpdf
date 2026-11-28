# 05: Docs, i18n, known gaps and acceptance evidence

**What to build:** The project documentation describes what actually ships: the selection action at the selection's end, the floating window with transient and pinned modes, partial stop and error behaviour, and real streaming. Stale known gaps about card placement, unpin availability and surface replacement are removed. All new interface strings exist in Simplified Chinese and English, the review inventory and screenshots cover the new states, and the complete acceptance evidence is recorded for review and the merge decision.

**Blocked by:** 01, 02, 03, 04

**Status:** ready-for-agent

- [ ] The project README describes the shipped behaviour and no longer lists the card-placement, unpin and one-surface-replacement gaps; its command list matches the tools actually used.
- [ ] Spec 0001 and 0002 agree; stale rules in the MVP record are marked or corrected.
- [ ] New strings exist in Simplified Chinese and English; no untranslated fallback appears in either UI language.
- [ ] Review inventory and screenshots cover: action at the selection's end and after scrolling; transient window in waiting, streaming, stopped and error states; pinned stage reused by a second translation; hidden and restored on Home and Settings; closed and unpinned states.
- [ ] Acceptance evidence is recorded: unit suite green, typecheck, production build, selection CDP harness green on both sample documents, window and streaming harness green, desktop mock-provider run, and the user's manual real-DeepSeek check completed.
