# AGENTS.md

XPDF is a local-only AI PDF reader: a Vite/React renderer that runs in a browser against a deterministic mock, and inside Electron where the main process holds the API key and calls the provider. Nothing about a document leaves the machine except an explicit translate, model-list or connection-test request.

Before changing behaviour, read the spec that governs it: [0001](docs/specs/0001-ai-pdf-reader-mvp.md) for the reader, platform seam and translation; [0002](docs/specs/0002-floating-translation-window.md) for the selection action, the floating window and streaming transport. [app/README.md](app/README.md) is the status, command and verified-evidence reference; [.scratch](.scratch) holds the tickets that turned those specs into work.

## The work loop

1. **Name the contract.** Implement what a spec section states, or amend that section first; a new capability gets the next numbered spec in `docs/specs/`. Behaviour the spec already states is fixed until the spec changes, and the spec's Out of Scope list is binding: a feature named there needs a spec decision, not a ticket.
2. **Work from the ticket.** `.scratch/<feature>/` is the tracker for one spec revision: a dependency-ordered table, numbered issues, a merge log. Each issue's checklist is the definition of done — tick every item, or replace one that no longer proves the behaviour with the check that does. A fix to a shipped feature joins that tracker's merge log.
3. **Put the decision at a seam.** The seams the specs name — translation service, platform contract (including the main-process stream loop), text-layer sentinel, translation session, selection placement, window geometry — are DOM-free or host-only on purpose. React components render state and wire events; they do not become the home of a decision.
4. **Prove it, then record it.** Run the gates for what you touched (below), then write the result where the repo keeps evidence: `Verified` in `app/README.md`, the acceptance note in the spec, and a dated line in the tracker's merge log. A gate counts only when you ran it here — the evidence line says what you ran and what it returned.
5. **Review before merge.** Read the diff twice — against the spec, and against this file. Fix findings test-first and log the pass with step 4.

## Gates

From `app/`, `pnpm test` and `pnpm build` (typecheck + production build) are the floor for every change. Beyond that, the behaviour decides the evidence:

| Behaviour you touched | Unit seam to extend | Real-engine proof |
|---|---|---|
| document loading, pdf.js assets | `tests/pdfjs-assets.test.ts` | `pnpm check:scan` |
| prompt, protocol mapping, error taxonomy | `tests/translation-service.test.ts`, `tests/protocols.test.ts` | none |
| model-kind classification, profile migration, editor kind prefill/override | `tests/model-kind.test.ts` | `pnpm capture:ui` |
| settings hydration from stored preferences | `tests/settings-hydration.test.ts` | none — a desktop restart against the real settings file |
| translation session, window state | `tests/translation-session.test.ts`, `tests/window-geometry.test.ts` | `pnpm check:window` |
| translation window content size | `tests/translation-font-size.test.ts` | `pnpm check:window`, `pnpm capture:ui` |
| selection, placement, text layer | `tests/selection-action.test.ts`, `tests/text-layer-selection.test.ts` | `pnpm check:selection` |
| stream transport | `tests/provider-stream.test.ts`, `tests/electron-platform.test.ts` | `pnpm check:streaming`, desktop run against `pnpm mock:provider` |
| UI, layout, i18n | none — component behaviour is deliberately not unit-tested | `pnpm build`, `pnpm capture:ui` |

The `check:*` harnesses and `capture:ui` drive a real Chrome against `pnpm dev`; start exactly one dev server first. They are review evidence, not part of `pnpm test`: run only the ones whose behaviour you touched, and keep their screenshots in `.screenshots/` as the record of what the browser actually did. The dev demo state (Settings → General) forces slow and failing streams.

## Invariants

- **The platform seam is the only host boundary.** `src/platform/types.ts` is the contract, `browser.ts` the mock, `electron.ts` the bridge over preload IPC. A new host capability lands in all three, in `electron/preload.cjs` and its main-process handler, and in `tests/platform-contract.test.ts` plus `tests/electron-platform.test.ts`.
- **Provider traffic starts in the main process; keys never come back.** The renderer sends request shapes containing `@@XPDF_API_KEY@@`; `electron/main.cjs` substitutes the OS-protected key, validates the endpoint and returns only a masked hint. There is no renderer path to a provider — the packaged renderer's CSP is `connect-src 'self'` — and no telemetry, analytics or sync may be added.
- **One floating window, two modes, session-only.** Transient and pinned are states of the DOM-free session in `src/translation/session.ts`. Geometry and text last for the app session; nothing about a translation is persisted.
- **A translation can end partial.** Stop and a mid-stream failure keep the received text with their status and Retry. Any change to the stream path preserves that.
- **Every string exists twice.** `src/i18n/messages.ts` holds `zhCN` (default, also the fallback) and `en` under flat dotted keys; components translate through `useT()`. A key missing from one catalog renders raw.
- **Rebuild the text layer, never append.** Zoom, fit-width and resize clear and rebuild the layer and install a fresh selection sentinel (`src/pdf/textLayerSelection.ts`); appending duplicates spans and breaks selection.

## Conventions

- TypeScript is strict with `noUnusedLocals`, `noUnusedParameters` and `noUncheckedIndexedAccess`; `pnpm build` is the typecheck. Imports use the `@/…` alias.
- No ESLint or Prettier. Match the file you are in: two spaces, single quotes, semicolons, trailing commas.
- Comments explain why, placed above the module or the non-obvious block; `electron/provider-stream.cjs` and `src/pdf/textLayerSelection.ts` are the models.
- Feature state lives in a per-feature `store.ts` (Zustand) over `platform.storage` with a versioned `StoredValue`; features do not reach into each other's stores.
- Real-engine tools share `tools/cdp-client.mjs` for launch, input, screenshots and the harness helpers; extend it rather than copying its plumbing into a new script.
- Commits are Conventional Commits with a module scope: `fix(reader): …`, `docs(tickets): …`, `test(tools): …`.
- Tests are `tests/*.test.ts`, one file per seam, headed by a comment naming the seam and what only a real engine can prove; jsdom files carry `// @vitest-environment jsdom`.

## Environment

- `app/` is the project root: install and run everything from there.
- `pnpm dev` serves `http://localhost:5173` with `strictPort`. Vite binds `::1` on this host, so tools probe `localhost`, never `127.0.0.1`.
- Electron will not launch from `node_modules` on this host: `pnpm electron:dev` and `electron:start` go through `tools/launch-electron.mjs`, which copies the runtime to `app/.electron-bin/` and retries with `--no-sandbox --disable-gpu` when startup dies. Desktop runs keep user data in `app/.electron-userdata/`.
- To watch desktop streaming, run `pnpm mock:provider` and point a custom OpenAI-chat profile at `http://127.0.0.1:8790/v1`; `MOCK_PROVIDER_DELAY_MS` slows the chunks.
- The sample PDFs are generated: change `tools/make-samples.mjs` and run `pnpm samples`, not the PDFs.
- Gitignored but load-bearing: `.dsh/` (this workspace's skill set), `docs/reference/` (the UPDF product reference behind the specs; 41 MB, read it in the main checkout), plus `.screenshots/`, `release/`, `app/.electron-bin/`. A fresh git worktree has none of them — copy `.dsh/` in before starting.
