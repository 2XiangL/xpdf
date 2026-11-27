# 07: AI profiles

**What to build:** Settings → AI manages named provider profiles: create, edit, delete, and choose the active profile. Provider presets fill protocol and base URL (DeepSeek first, plus OpenAI Chat Completions, OpenAI Responses, Anthropic, Gemini via OpenAI-compatible, Qwen, Kimi, GLM, OpenRouter, Ollama, LM Studio, custom OpenAI-compatible); protocol remains independently selectable; the form carries model, per-profile custom instructions and a write-only masked API key. Profiles persist (keys are session-only in phase 1).

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] Profile list shows name, protocol, base URL host, model and active marker.
- [ ] Create/edit/delete work; deleting the active profile requires choosing another.
- [ ] Preset selection fills protocol and base URL; every field stays editable.
- [ ] Model and custom instructions round-trip; the key field is write-only and masked after save.
- [ ] Profiles persist through the platform seam; keys never appear in persisted settings.
- [ ] Validation blocks saving without a name, base URL or model, with field-level messages.
