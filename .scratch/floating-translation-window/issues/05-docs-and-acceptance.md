# 05: Docs, i18n, known gaps and acceptance evidence

**What to build:** The project documentation describes what actually ships: the selection action at the selection's end, the floating window with transient and pinned modes, partial stop and error behaviour, and real streaming. Stale known gaps about card placement, unpin availability and surface replacement are removed. All new interface strings exist in Simplified Chinese and English, the review inventory and screenshots cover the new states, and the complete acceptance evidence is recorded for review and the merge decision.

**Blocked by:** 01, 02, 03, 04

**Status:** done

- [x] The project README describes the shipped behaviour and no longer lists the card-placement, unpin and one-surface-replacement gaps; its command list matches the tools actually used.
- [x] Spec 0001 and 0002 agree; stale rules in the MVP record are marked or corrected.
- [x] New strings exist in Simplified Chinese and English; no untranslated fallback appears in either UI language.
- [x] Review inventory and screenshots cover: action at the selection's end and after scrolling; transient window in waiting, streaming, stopped and error states; pinned stage reused by a second translation; hidden and restored on Home and Settings; closed and unpinned states.
- [ ] Acceptance evidence is recorded: unit suite green, typecheck, production build, selection CDP harness green on both sample documents, window and streaming harness green, desktop mock-provider run, and the user's manual real-DeepSeek check completed.

**Merger note (2026-11-29):** the four checked items and the automated acceptance evidence are verified on the merged tree and recorded in `app/README.md` (89 tests in 8 files, typecheck, production build, selection 28/28, window 28/28, streaming 7/7, 20-state capture; the desktop mock-provider fast/slow run is ticket 04's recorded evidence). The remaining unchecked item is only the manual real-DeepSeek desktop check on the new surface: it is the user's post-integration merge gate and not an agent-completable item.
