# 06: Chinese/English UI and General settings

**What to build:** All UI chrome is localized with Simplified Chinese as default and English as an option, switchable in Settings → General and applied immediately; General also carries the default translation target language and the translation context mode (paragraph or selection only). All three settings persist through the platform seam. Target language is independent of UI language.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] Every chrome string renders from the message catalogs; no hard-coded user-facing English remains.
- [ ] Switching UI language applies immediately and survives reload.
- [ ] General settings expose target language (Simplified Chinese / English) and context mode.
- [ ] Changing UI language does not change target language or context mode.
- [ ] Settings persistence is versioned and covered by the platform contract test.
