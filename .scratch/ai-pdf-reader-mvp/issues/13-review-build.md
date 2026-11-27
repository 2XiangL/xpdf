# 13: Phase-1 review build

**What to build:** A dev-only demo control that forces every provider condition (normal stream, slow stream, authentication error, rate limit, network error, empty response) so every UI state can be reviewed deterministically. Every state in the phase-1 review inventory is reachable; the build makes no network calls and mock keys are inert. Screenshots and a dev-server URL are delivered for design review.

**Blocked by:** 02, 04, 05, 08, 10, 11, 12

**Status:** ready-for-agent

- [ ] Demo control exposes normal, slow, auth-error, rate-limit, network-error and empty-response states.
- [ ] Every review-inventory surface and edge state (no document, no provider, over-long selection, no outline, multi-tab, pinned panel) is reachable.
- [ ] No network requests occur; the browser devtools Network panel stays empty during a full review pass.
- [ ] No console errors or unhandled rejections during a full review pass.
- [ ] Screenshots and a running dev-server URL are produced for review.
