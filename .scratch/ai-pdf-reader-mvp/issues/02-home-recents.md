# 02: Home — recents and continue reading

**What to build:** Documents opened in the app appear on Home as recents (thumbnail, title, last page, relative time); clicking one reopens it at its last page; a "continue reading" entry opens the most recent document; the empty state explains opening a file and the select→translate gesture. Recents and last-page positions persist through the platform storage seam.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Opening a document adds it to recents, newest first, and survives reload.
- [ ] Clicking a recent reopens that document at its last page.
- [ ] Continue reading opens the most recent document at its last page.
- [ ] Empty state teaches both opening a file and selecting text to translate.
- [ ] Recents display thumbnail, title, last page and relative time.
- [ ] Platform contract test covers recents/settings round-trip and storage versioning.
