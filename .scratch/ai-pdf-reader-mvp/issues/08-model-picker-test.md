# 08: Model picker and connection test (mocked)

**What to build:** A profile can fetch its provider's model list (mocked in phase 1) and pick from it, while manual model entry always remains possible. A "Test connection" action performs a minimal request and reports success with first-token latency, or the correctly mapped failure; invalid URLs and models produce clear validation messages.

**Blocked by:** 07

**Status:** ready-for-agent

- [ ] Fetch models populates a picker from the mocked provider list for the selected preset.
- [ ] Selecting a model writes it into the profile; manual entry still works when fetching fails.
- [ ] Test connection reports success and latency for a valid profile.
- [ ] Test connection reports authentication and model errors with actionable messages.
- [ ] Invalid base URL formats are rejected before any request.
