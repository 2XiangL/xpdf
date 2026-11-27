# 10: Responses and Anthropic protocols

**What to build:** A profile configured with the OpenAI Responses protocol or the Anthropic Messages protocol streams correctly into the same translation card, using protocol-specific request mapping and stream parsing. Switching protocol changes only the wire mapping, never card or service behavior.

**Blocked by:** 09

**Status:** ready-for-agent

- [ ] A Responses-protocol profile produces a streamed translation in the card.
- [ ] An Anthropic-protocol profile produces a streamed translation in the card.
- [ ] Fixture tests cover request mapping and stream parsing for both protocols.
- [ ] Protocol selection in settings changes only wire behavior; prompt and card behavior are identical.
- [ ] Malformed or empty streams map to the protocol error category.
