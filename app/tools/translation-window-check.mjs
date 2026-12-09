// Real-engine checks for the floating translation window, driven through the
// Chrome DevTools Protocol with real mouse and keyboard input.
//
// A dev server must already be running:
//   node node_modules/vite/bin/vite.js --port 5173
// then:
//   node tools/translation-window-check.mjs       (or: pnpm check:window)
//
// A mock AI profile is seeded into localStorage before load, so translations run
// against the browser mock AI client and every window state is reachable without
// a key or the Electron transport.
//
// Scenarios:
//   window-opens-near-action   Translate opens one window just below the action,
//                        clamped inside the app window, in transient mode.
//   window-fixed-on-scroll     wheel scrolling the document never moves or
//                        closes the window.
//   zoom-keeps-window     zooming rebuilds the text layer without moving or
//                        closing the window.
//   transient-outside-click    a pointer-down outside a transient window
//                        dismisses it.
//   pinned-ignores-outside-and-escape   a pinned stage ignores outside clicks
//                        and Escape.
//   pin-inherits-translation   a second translation streams into the same
//                        pinned window at the same geometry.
//   unpin-keeps-geometry  Unpin returns transient at the same position/size.
//   close-ends-pin-mode   closing a pinned window ends pin mode; the next
//                        translation opens transient again.
//   stop-keeps-partial-and-retry   Stop keeps partial text with a stopped
//                        status, and Retry keeps the same window geometry.
//   resize-clamps        dragging the resize corner grows the window and
//                        clamps it inside the app window; pin keeps the size.
//   app-resize-keeps-window    resizing the app window re-clamps without
//                        closing the window.
//   auto-height-clamped   content growth near the bottom never pushes the
//                        footer or the resize handle off-screen.
//   resized-size-survives-translation   a resized transient window keeps its
//                        explicit size when the next translation replaces it.
//   font-size-adjust      A+/A- step the rendered translation text through the
//                        six fixed content sizes 11..21 px, the pair disables at
//                        the bounds, and the chosen size survives a second
//                        translation and a page reload.
//
// Screenshots land in .screenshots/ for review (gitignored).
//
// Env: XPDF_URL (only this page instead of both samples), XPDF_READY,
//      XPDF_CDP_PORT (default 9416), XPDF_SHOTS, XPDF_PROFILE, CHROME_PATH.
//
// Exit code 0 when every scenario passes, 1 otherwise.
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Cdp,
  MOCK_PROFILE_SCRIPT,
  createRecorder,
  launchChrome,
  round,
  selectLine,
  waitForGone,
  windowState,
} from './cdp-client.mjs';

const DOCUMENTS = process.env.XPDF_URL
  ? [{ name: 'custom', url: process.env.XPDF_URL }]
  : [
      { name: 'sample-en', url: 'http://localhost:5173/?sample=sample-en' },
      { name: 'sample-zh', url: 'http://localhost:5173/?sample=sample-zh' },
    ];
const READY =
  process.env.XPDF_READY ??
  "document.querySelectorAll('[data-page-index] .textLayer span').length > 8";
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9416);
const PROFILE_DIR = resolve(process.env.XPDF_PROFILE ?? '.chrome-temp-window-check');
const SHOTS = resolve(process.env.XPDF_SHOTS ?? '../.screenshots');
const VIEWPORT = { width: 1280, height: 900 };

const ACTION_POINT =
  '(() => {' +
  '  const el = document.querySelector("[data-testid=selection-action] button");' +
  '  if (!el) return null;' +
  '  const rect = el.getBoundingClientRect();' +
  '  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2), left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };' +
  '})()';

const SCROLL_STATE =
  '(() => {' +
  '  const page = document.querySelector("[data-page-index]");' +
  '  const scroller = page ? page.closest(".overflow-auto") : null;' +
  '  if (!scroller) return null;' +
  '  return { top: scroller.scrollTop, left: scroller.scrollLeft };' +
  '})()';

/** The rendered content size plus the state of the two size-step controls. */
const FONT_SIZE_STATE =
  '(() => {' +
  '  const win = document.querySelector("[data-testid=translation-window]");' +
  '  if (!win) return null;' +
  '  const text = win.querySelector("[data-testid=translation-text]");' +
  '  const increase = win.querySelector("[data-testid=translation-font-increase]");' +
  '  const decrease = win.querySelector("[data-testid=translation-font-decrease]");' +
  '  return {' +
  '    size: text ? Number.parseFloat(getComputedStyle(text).fontSize) : null,' +
  '    increaseDisabled: Boolean(increase && increase.disabled),' +
  '    decreaseDisabled: Boolean(decrease && decrease.disabled),' +
  '  };' +
  '})()';

const FREE_POINT =
  '(() => {' +
  '  const win = document.querySelector("[data-testid=translation-window]");' +
  '  const rect = win ? win.getBoundingClientRect() : null;' +
  '  const page = document.querySelector("[data-page-index]");' +
  '  const scroller = page ? page.closest(".overflow-auto") : null;' +
  '  if (!scroller) return null;' +
  '  const bounds = scroller.getBoundingClientRect();' +
  '  const usable = (x, y) => {' +
  '    if (x < 4 || y < 4 || x > window.innerWidth - 4 || y > window.innerHeight - 4) return false;' +
  '    if (rect && x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) return false;' +
  '    const el = document.elementFromPoint(x, y);' +
  '    if (!el) return false;' +
  '    if (el.closest("[data-testid=translation-window]")) return false;' +
  '    if (el.closest("[data-testid=selection-action]")) return false;' +
  '    if (el.closest("button")) return false;' +
  '    if (!scroller.contains(el)) return false;' +
  '    return true;' +
  '  };' +
  '  const top = Math.max(bounds.top + 20, 150);' +
  '  const bottom = Math.min(bounds.bottom - 20, window.innerHeight - 40);' +
  '  const left = Math.max(bounds.left + 20, 40);' +
  '  const right = Math.min(bounds.right - 20, window.innerWidth - 40);' +
  '  for (let y = top; y < bottom; y += 20) {' +
  '    for (let x = left; x < right; x += 20) {' +
  '      if (usable(x, y)) return { x: x, y: y };' +
  '    }' +
  '  }' +
  '  return null;' +
  '})()';

const recorder = createRecorder({ countSkips: true });
let documentName = '';

function describeRect(rect) {
  return '[x ' + round(rect.left) + ', y ' + round(rect.top) + ', ' + round(rect.width) + ' x ' + round(rect.height) + ']';
}

function sameRect(a, b, tolerance) {
  const tol = tolerance ?? 1.5;
  return (
    Math.abs(a.left - b.left) <= tol &&
    Math.abs(a.top - b.top) <= tol &&
    Math.abs(a.width - b.width) <= tol &&
    Math.abs(a.height - b.height) <= tol
  );
}

function samePosition(a, b, tolerance) {
  const tol = tolerance ?? 1.5;
  return Math.abs(a.left - b.left) <= tol && Math.abs(a.top - b.top) <= tol;
}

function insideViewport(rect, viewport, tolerance) {
  const tol = tolerance ?? 1;
  return (
    rect.left >= -tol &&
    rect.top >= -tol &&
    rect.right <= viewport.width + tol &&
    rect.bottom <= viewport.height + tol
  );
}

async function waitForWindow(cdp, timeoutMs) {
  await cdp.waitFor(
    'Boolean(document.querySelector("[data-testid=translation-window]"))',
    timeoutMs ?? 15000,
    'translation window',
  );
  return windowState(cdp);
}

async function waitForTranslationText(cdp, timeoutMs) {
  await cdp.waitFor(
    '(() => {' +
      '  const el = document.querySelector("[data-testid=translation-window]");' +
      '  if (!el) return false;' +
      '  const status = el.dataset.windowStatus;' +
      '  return (status === "streaming" || status === "complete") && Boolean(document.querySelector("[data-testid=translation-body]").textContent.trim());' +
      '})()',
    timeoutMs ?? 15000,
    'translation text',
  );
  return windowState(cdp);
}

async function dismissWindow(cdp) {
  const state = await windowState(cdp);
  if (!state.count) return;
  await cdp.evaluate(
    'document.querySelector("[data-testid=translation-close]")?.click()',
  );
  await waitForGone(cdp, '[data-testid=translation-window]', 4000);
}

async function pointFor(cdp, testId, offsetX) {
  return cdp.evaluate(
    '(() => {' +
      '  const el = document.querySelector("[data-testid=' + testId + ']");' +
      '  if (!el) return null;' +
      '  const rect = el.getBoundingClientRect();' +
      '  return { x: Math.round(rect.left + ' + (offsetX ?? 0) + '), y: Math.round(rect.top + rect.height / 2), width: rect.width, height: rect.height };' +
      '})()',
  );
}

async function clickTestId(cdp, testId) {
  const point = await pointFor(cdp, testId, 0);
  if (!point) return false;
  await cdp.click(point.x, point.y);
  return true;
}

async function fontSizeState(cdp) {
  return cdp.evaluate(FONT_SIZE_STATE);
}

/**
 * Clicks one content-size step and waits for the rendered translation text to
 * reach `expected` px. A disabled control makes the click a no-op, so callers
 * only ask for steps that are available.
 */
async function stepFontSize(cdp, direction, expected) {
  const testId =
    direction === 'larger'
      ? 'translation-font-increase'
      : 'translation-font-decrease';
  await clickTestId(cdp, testId);
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const win = document.querySelector("[data-testid=translation-window]");' +
        '  const text = win ? win.querySelector("[data-testid=translation-text]") : null;' +
        '  return Boolean(text) && Math.round(Number.parseFloat(getComputedStyle(text).fontSize)) === ' + expected + ';' +
        '})()',
      4000,
      'content size ' + expected + ' px',
    );
  } catch (error) {
    // The caller compares the returned state with the expected size.
  }
  return fontSizeState(cdp);
}

async function dragTestId(cdp, testId, dx, dy, offsetX) {
  const point = await pointFor(cdp, testId, offsetX ?? 0);
  if (!point) return false;
  await cdp.hover(point.x, point.y);
  await cdp.press(point.x, point.y);
  await sleep(60);
  const steps = 8;
  for (let index = 1; index <= steps; index += 1) {
    await cdp.move(
      Math.round(point.x + (dx * index) / steps),
      Math.round(point.y + (dy * index) / steps),
    );
    await sleep(25);
  }
  await cdp.release(point.x + dx, point.y + dy);
  await sleep(150);
  return true;
}

async function dragHeader(cdp, dx, dy) {
  return dragTestId(cdp, 'translation-window-header', dx, dy, 40);
}

async function clickAction(cdp) {
  const point = await cdp.evaluate(ACTION_POINT);
  if (!point) return null;
  await cdp.click(point.x, point.y);
  return point;
}

async function translate(cdp) {
  const line = await selectLine(cdp);
  if (!line) return { ok: false, reason: 'no selectable line or action' };
  const action = await clickAction(cdp);
  if (!action) return { ok: false, reason: 'action vanished before clicking' };
  const win = await waitForWindow(cdp);
  return { ok: true, action: action, window: win };
}

async function outsidePoint(cdp) {
  const point = await cdp.evaluate(FREE_POINT);
  if (!point) return null;
  return point;
}

async function scenarioOpens(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('window-opens-near-action', false, started.reason);
    return false;
  }
  const state = await waitForTranslationText(cdp);
  const inside = insideViewport(state.rect, state.viewport);
  const belowOrAbove =
    state.rect.bottom <= started.action.top - 2 ||
    state.rect.top >= started.action.bottom - 2;
  const ok =
    started.window.count === 1 &&
    state.mode === 'transient' &&
    inside &&
    belowOrAbove;
  recorder.record(
    'window-opens-near-action',
    ok,
    'action ' + describeRect(started.action) + ', window ' + describeRect(state.rect) + ', mode ' + state.mode + ', status ' + state.status + ', inside app window ' + inside,
  );
  await cdp.screenshot(shots + '/' + documentName + '-transient.png');
  return true;
}

async function scenarioFixedOnScroll(cdp) {
  const before = await windowState(cdp);
  if (!before.count) {
    recorder.record('window-fixed-on-scroll', false, 'no window to scroll under');
    return false;
  }
  const point = await outsidePoint(cdp);
  const scrollerBefore = await cdp.evaluate(SCROLL_STATE);
  if (!point) {
    recorder.record('window-fixed-on-scroll', false, 'no scroll point outside the window');
    return false;
  }
  for (let index = 0; index < 3; index += 1) {
    await cdp.wheel(point.x, point.y, 420);
    await sleep(120);
  }
  let scrolled = false;
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const page = document.querySelector("[data-page-index]");' +
        '  const scroller = page ? page.closest(".overflow-auto") : null;' +
        '  return Boolean(scroller) && scroller.scrollTop > ' + (scrollerBefore ? scrollerBefore.top + 40 : 40) + ';' +
        '})()',
      6000,
      'reader scrolled',
    );
    scrolled = true;
  } catch (error) {
    scrolled = false;
  }
  await sleep(250);
  const after = await windowState(cdp);
  const ok =
    scrolled && after.count === 1 && samePosition(before.rect, after.rect);
  recorder.record(
    'window-fixed-on-scroll',
    ok,
    'scrollTop ' + (scrollerBefore ? scrollerBefore.top : '?') + ' -> ' + JSON.stringify(await cdp.evaluate(SCROLL_STATE)) + '; window ' + describeRect(before.rect) + ' -> ' + describeRect(after.rect) + ' (auto height may grow with content)',
  );
  return ok;
}

async function scenarioZoomKeeps(cdp) {
  const before = await windowState(cdp);
  if (!before.count) {
    recorder.record('zoom-keeps-window', false, 'no window before zoom');
    return false;
  }
  const canvasBefore = await cdp.evaluate(
    'document.querySelector("[data-page-index] canvas") ? document.querySelector("[data-page-index] canvas").style.width : null',
  );
  await cdp.evaluate(
    '(() => {' +
      '  const icon = document.querySelector("svg.lucide-zoom-in");' +
      '  const button = icon ? icon.closest("button") : null;' +
      '  if (!button) return false;' +
      '  button.click();' +
      '  return true;' +
      '})()',
  );
  let zoomed = false;
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const canvas = document.querySelector("[data-page-index] canvas");' +
        '  return Boolean(canvas) && canvas.style.width !== ' + JSON.stringify(canvasBefore) + ';' +
        '})()',
      10000,
      'zoomed canvas',
    );
    zoomed = true;
  } catch (error) {
    zoomed = false;
  }
  await sleep(400);
  const after = await windowState(cdp);
  const ok = zoomed && after.count === 1 && samePosition(before.rect, after.rect);
  recorder.record(
    'zoom-keeps-window',
    ok,
    'zoom ' + (zoomed ? 'applied' : 'not applied') + '; window ' + describeRect(before.rect) + ' -> ' + describeRect(after.rect) + ', mode ' + after.mode,
  );
  return ok;
}

async function scenarioTransientOutsideClick(cdp) {
  const before = await windowState(cdp);
  if (!before.count || before.mode !== 'transient') {
    recorder.record('transient-outside-click', false, 'no transient window to dismiss');
    return false;
  }
  const point = await outsidePoint(cdp);
  if (!point) {
    recorder.record('transient-outside-click', false, 'no outside point found');
    return false;
  }
  await cdp.click(point.x, point.y);
  const gone = await waitForGone(cdp, 'translation-window', 4000);
  recorder.record(
    'transient-outside-click',
    gone,
    'outside pointer-down at (' + point.x + ', ' + point.y + '); window ' + (gone ? 'dismissed' : 'still present'),
  );
  return gone;
}

async function scenarioPinned(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('pinned-ignores-outside-and-escape', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const pinnedClick = await clickTestId(cdp, 'translation-pin');
  let pinned = null;
  try {
    pinned = await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-window]"); return el ? el.dataset.windowMode === "pinned" : false; })()',
      4000,
      'pinned mode',
    );
  } catch (error) {
    pinned = null;
  }
  await sleep(250);
  const point = await outsidePoint(cdp);
  if (point) await cdp.click(point.x, point.y);
  await sleep(450);
  const afterOutside = await windowState(cdp);
  await cdp.pressKey('Escape');
  await sleep(400);
  const afterEscape = await windowState(cdp);
  const ok =
    pinnedClick &&
    afterOutside.count === 1 &&
    afterOutside.mode === 'pinned' &&
    afterEscape.count === 1 &&
    afterEscape.mode === 'pinned';
  recorder.record(
    'pinned-ignores-outside-and-escape',
    ok,
    'pin clicked ' + pinnedClick + '; outside click -> ' + (afterOutside.count ? afterOutside.mode : 'dismissed') + '; Escape -> ' + (afterEscape.count ? afterEscape.mode : 'dismissed'),
  );
  await cdp.screenshot(shots + '/' + documentName + '-pinned.png');
  return ok;
}

async function scenarioPinInheritance(cdp, shots) {
  const beforePin = await windowState(cdp);
  if (!beforePin.count || beforePin.mode !== 'pinned') {
    recorder.record('pin-inherits-translation', false, 'window is not pinned');
    return false;
  }
  // Give the next selection room: move the pinned stage away from the text.
  await dragHeader(cdp, -300, 60);
  const moved = await windowState(cdp);
  if (!moved.count) {
    recorder.record('pin-inherits-translation', false, 'could not move the pinned window');
    return false;
  }
  const firstId = moved.translationId;
  const textBefore = moved.text;
  const line = await selectLine(cdp);
  if (!line) {
    recorder.record('pin-inherits-translation', false, 'no selectable line clear of the pinned window');
    return false;
  }
  await clickAction(cdp);
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const el = document.querySelector("[data-testid=translation-window]");' +
        '  return Boolean(el) && el.dataset.translationId !== ' + JSON.stringify(firstId) + ';' +
        '})()',
      15000,
      'second translation in the same window',
    );
  } catch (error) {
    // Reported below.
  }
  const inherited = await waitForTranslationText(cdp, 15000).catch(() => null);
  await sleep(250);
  const after = await windowState(cdp);
  const textChanged = Boolean(inherited) && after.text !== textBefore;
  const ok =
    after.count === 1 &&
    after.mode === 'pinned' &&
    samePosition(after.rect, moved.rect) &&
    textChanged;
  recorder.record(
    'pin-inherits-translation',
    ok,
    'window count ' + after.count + ', mode ' + after.mode + ', geometry ' + describeRect(moved.rect) + ' -> ' + describeRect(after.rect) + ', content ' + (textChanged ? 'replaced' : 'unchanged'),
  );
  await cdp.screenshot(shots + '/' + documentName + '-pinned-inherited.png');
  return ok;
}

async function scenarioUnpin(cdp, shots) {
  const before = await windowState(cdp);
  if (!before.count || before.mode !== 'pinned') {
    recorder.record('unpin-keeps-geometry', false, 'window is not pinned');
    return false;
  }
  await dragHeader(cdp, 40, 30);
  const moved = await windowState(cdp);
  const unpinClick = await clickTestId(cdp, 'translation-pin');
  let unpinned = false;
  try {
    await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-window]"); return el ? el.dataset.windowMode === "transient" : false; })()',
      4000,
      'transient mode',
    );
    unpinned = true;
  } catch (error) {
    unpinned = false;
  }
  await sleep(250);
  const after = await windowState(cdp);
  const ok =
    unpinClick &&
    unpinned &&
    after.count === 1 &&
    after.mode === 'transient' &&
    sameRect(moved.rect, after.rect);
  recorder.record(
    'unpin-keeps-geometry',
    ok,
    'Unpin clicked ' + unpinClick + '; mode ' + after.mode + '; geometry ' + describeRect(moved.rect) + ' -> ' + describeRect(after.rect),
  );
  await cdp.screenshot(shots + '/' + documentName + '-unpinned.png');
  const point = await outsidePoint(cdp);
  if (point) await cdp.click(point.x, point.y);
  const gone = await waitForGone(cdp, 'translation-window', 4000);
  recorder.record(
    'unpinned-transient-dismisses',
    gone,
    'outside pointer-down after unpin; window ' + (gone ? 'dismissed' : 'still present'),
  );
  return ok && gone;
}

async function scenarioCloseEndsPinMode(cdp) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('close-ends-pin-mode', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  await clickTestId(cdp, 'translation-pin');
  await sleep(300);
  const pinned = await windowState(cdp);
  const closeClick = await clickTestId(cdp, 'translation-close');
  const gone = await waitForGone(cdp, 'translation-window', 4000);
  const reopened = await translate(cdp);
  const reopenedState = reopened.ok ? await windowState(cdp) : null;
  const ok =
    pinned.mode === 'pinned' &&
    closeClick &&
    gone &&
    Boolean(reopenedState) &&
    reopenedState.count === 1 &&
    reopenedState.mode === 'transient';
  recorder.record(
    'close-ends-pin-mode',
    ok,
    'pinned close ' + (gone ? 'closed the window' : 'did not close') + '; next translation opened ' + (reopenedState ? reopenedState.mode : 'nothing'),
  );
  if (reopenedState && reopenedState.count) await dismissWindow(cdp);
  return ok;
}

async function scenarioStopAndRetry(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('stop-keeps-partial-and-retry', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const streaming = await windowState(cdp);
  const stopClick = await clickTestId(cdp, 'translation-stop');
  let stopped = null;
  try {
    await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-window]"); return el ? el.dataset.windowStatus === "stopped" : false; })()',
      5000,
      'stopped status',
    );
    stopped = await windowState(cdp);
  } catch (error) {
    stopped = null;
  }
  const retryVisible = await cdp.evaluate(
    'Boolean(document.querySelector("[data-testid=translation-retry]"))',
  );
  const okStop =
    stopClick &&
    Boolean(stopped) &&
    stopped.status === 'stopped' &&
    stopped.text.trim().length > 0 &&
    retryVisible;
  recorder.record(
    'stop-keeps-partial-and-retry',
    okStop,
    'Stop clicked ' + stopClick + '; status ' + (stopped ? stopped.status : 'missing') + '; partial ' + (stopped ? stopped.text.trim().length : 0) + ' chars; Retry ' + (retryVisible ? 'visible' : 'missing'),
  );
  if (stopped) await cdp.screenshot(shots + '/' + documentName + '-stopped.png');
  if (!okStop) {
    await dismissWindow(cdp);
    return false;
  }
  const retryClick = await clickTestId(cdp, 'translation-retry');
  let retried = false;
  try {
    await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-window]"); if (!el) return false; const status = el.dataset.windowStatus; return status === "requesting" || status === "streaming" || status === "complete"; })()',
      6000,
      'retried status',
    );
    retried = true;
  } catch (error) {
    retried = false;
  }
  await sleep(200);
  const after = await windowState(cdp);
  const ok =
    retryClick &&
    retried &&
    after.count === 1 &&
    after.status !== 'stopped' &&
    samePosition(after.rect, streaming.rect);
  recorder.record(
    'retry-keeps-geometry',
    ok,
    'Retry clicked ' + retryClick + '; status ' + after.status + '; geometry ' + describeRect(streaming.rect) + ' -> ' + describeRect(after.rect),
  );
  await dismissWindow(cdp);
  return ok;
}

async function scenarioResize(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('resize-clamps', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const before = await windowState(cdp);
  await dragTestId(cdp, 'translation-window-resize', 120, 80);
  await sleep(250);
  const grown = await windowState(cdp);
  const grew =
    grown.count === 1 &&
    grown.rect.width > before.rect.width + 80 &&
    grown.rect.height > before.rect.height + 40 &&
    samePosition(grown.rect, before.rect);
  await clickTestId(cdp, 'translation-pin');
  await sleep(300);
  const pinned = await windowState(cdp);
  const pinKeptSize =
    pinned.mode === 'pinned' && sameRect(pinned.rect, grown.rect);
  await dragHeader(cdp, 2000, 2000);
  const dragged = await windowState(cdp);
  const dragInside =
    dragged.count === 1 && insideViewport(dragged.rect, dragged.viewport);
  await dragTestId(cdp, 'translation-window-resize', 2000, 2000);
  await sleep(350);
  const clamped = await windowState(cdp);
  const inside = clamped.count === 1 && insideViewport(clamped.rect, clamped.viewport);
  const ok = grew && pinKeptSize && dragInside && inside;
  recorder.record(
    'resize-clamps',
    ok,
    'grew ' + describeRect(before.rect) + ' -> ' + describeRect(grown.rect) + ' (' + grew + '); pinned kept size ' + pinKeptSize + '; drag to the edge -> ' + describeRect(dragged.rect) + ' inside ' + dragInside + '; resize to the edge -> ' + describeRect(clamped.rect) + ' inside ' + inside,
  );
  await cdp.screenshot(shots + '/' + documentName + '-resized.png');
  await dismissWindow(cdp);
  return ok;
}

async function scenarioAppResize(cdp) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('app-resize-keeps-window', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const before = await windowState(cdp);
  await cdp.setViewport(1120, 760);
  await sleep(700);
  const after = await windowState(cdp);
  const inside = after.count === 1 && insideViewport(after.rect, after.viewport);
  await cdp.setViewport(VIEWPORT.width, VIEWPORT.height);
  await sleep(400);
  const restored = await windowState(cdp);
  const ok =
    after.count === 1 && inside && restored.count === 1 && insideViewport(restored.rect, restored.viewport);
  recorder.record(
    'app-resize-keeps-window',
    ok,
    'window ' + describeRect(before.rect) + ' -> ' + (after.count ? describeRect(after.rect) : 'gone') + ' after app resize; inside ' + inside + '; after restore ' + (restored.count ? describeRect(restored.rect) : 'gone'),
  );
  await dismissWindow(cdp);
  return ok;
}


/**
 * The reader-adjustable content size. A+ / A- move the rendered translation
 * text through the six fixed sizes, the pair disables at the bounds, and the
 * chosen size survives a second translation and a page reload.
 */
async function scenarioFontSizeAdjust(cdp, shots, url) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('font-size-adjust', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  // The preference is shared by design, so a second document run may start at
  // any allowed size; walk back to the default before checking the steps.
  let state = await fontSizeState(cdp);
  for (let guard = 0; state && state.size > 13 && guard < 6; guard += 1) {
    state = await stepFontSize(cdp, 'smaller', state.size - 2);
  }
  for (let guard = 0; state && state.size < 13 && guard < 6; guard += 1) {
    state = await stepFontSize(cdp, 'larger', state.size + 2);
  }
  const atDefault = Boolean(state) && state.size === 13;
  const to15 = atDefault ? await stepFontSize(cdp, 'larger', 15) : null;
  const to17 =
    to15 && to15.size === 15 ? await stepFontSize(cdp, 'larger', 17) : null;
  const at17 = Boolean(to17) && to17.size === 17;

  let atMax = to17;
  for (let guard = 0; atMax && !atMax.increaseDisabled && guard < 4; guard += 1) {
    atMax = await stepFontSize(cdp, 'larger', atMax.size + 2);
  }
  const maxReached =
    Boolean(atMax) && atMax.size === 21 && atMax.increaseDisabled;
  const atMaxWindow = await windowState(cdp);
  const insideAtMax =
    atMaxWindow.count === 1 && insideViewport(atMaxWindow.rect, atMaxWindow.viewport);
  await cdp.screenshot(shots + '/' + documentName + '-font-size-max.png');

  let atMin = atMax;
  for (let guard = 0; atMin && !atMin.decreaseDisabled && guard < 6; guard += 1) {
    atMin = await stepFontSize(cdp, 'smaller', atMin.size - 2);
  }
  const minReached =
    Boolean(atMin) && atMin.size === 11 && atMin.decreaseDisabled;

  // Leave a known mid size to carry through the two persistence checks.
  let chosen = atMin;
  for (let guard = 0; chosen && chosen.size < 17 && guard < 6; guard += 1) {
    chosen = await stepFontSize(cdp, 'larger', chosen.size + 2);
  }

  // A pointer selection would first dismiss the transient window, so make the
  // next selection without a pointer-down and use the translate shortcut.
  const beforeSecond = await windowState(cdp);
  await cdp.evaluate(
    '(() => {' +
      '  const page = document.querySelector("[data-page-index]");' +
      '  const spans = [...page.querySelectorAll(".textLayer span")].filter((span) => (span.textContent || "").trim().length > 20);' +
      '  const span = spans[Math.min(2, spans.length - 1)];' +
      '  if (!span || !span.firstChild) return false;' +
      '  const range = document.createRange();' +
      '  range.setStart(span.firstChild, 1);' +
      '  range.setEnd(span.firstChild, Math.min(12, span.firstChild.textContent.length));' +
      '  const selection = window.getSelection();' +
      '  selection.removeAllRanges();' +
      '  selection.addRange(range);' +
      '  document.dispatchEvent(new Event("selectionchange"));' +
      '  return true;' +
      '})()',
  );
  await sleep(400);
  await cdp.pressKey('E', { modifiers: 10, code: 'KeyE', keyCode: 69 }); // Ctrl+Shift+E
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const el = document.querySelector("[data-testid=translation-window]");' +
        '  return Boolean(el) && el.dataset.translationId !== ' + JSON.stringify(beforeSecond.translationId) + ';' +
        '})()',
      15000,
      'the next translation to replace the content',
    );
  } catch (error) {
    // Reported by the assertion below.
  }
  await waitForTranslationText(cdp, 15000).catch(() => null);
  await sleep(250);
  const afterSecond = await fontSizeState(cdp);
  const survivedSecond = Boolean(afterSecond) && afterSecond.size === 17;

  // Reload: mark the old document first so nothing below can pass against it,
  // then require a fresh one. The mock profile seed is idempotent, so the app
  // has to hydrate the stored preference instead of being re-seeded.
  await cdp.evaluate('window.__xpdfBeforeReload = true');
  await cdp.navigate(url);
  await cdp.waitFor(
    'typeof window.__xpdfBeforeReload === "undefined" && document.readyState === "complete"',
    60000,
    'a new document after the reload',
  );
  await cdp.waitFor(READY, 60000, 'page ready after reload');
  await cdp.waitFor(
    'document.querySelector("[data-page-index] canvas")?.width > 0',
    30000,
    'reader canvas after reload',
  );
  await sleep(1400);
  const reopened = await translate(cdp);
  const afterReload = reopened.ok
    ? await waitForTranslationText(cdp, 15000)
        .then(() => fontSizeState(cdp))
        .catch(() => null)
    : null;
  const survivedReload = Boolean(afterReload) && afterReload.size === 17;

  const ok =
    atDefault &&
    at17 &&
    maxReached &&
    minReached &&
    insideAtMax &&
    survivedSecond &&
    survivedReload;
  recorder.record(
    'font-size-adjust',
    ok,
    'default ' + (state ? state.size : '?') + '; stepped 15 then 17 (' + at17 + '); max ' + (atMax ? atMax.size + ' disabled ' + atMax.increaseDisabled : 'missing') + ' inside ' + insideAtMax + '; min ' + (atMin ? atMin.size + ' disabled ' + atMin.decreaseDisabled : 'missing') + '; second translation kept 17 ' + survivedSecond + '; reload kept 17 ' + survivedReload,
  );
  await cdp.screenshot(shots + '/' + documentName + '-font-size-persisted.png');
  await dismissWindow(cdp);
  return ok;
}

/**
 * Content growth must never push the footer or the resize handle off-screen.
 * Drags the still-short window to the bottom while it streams, then checks
 * every later landing spot stays inside the app window.
 */
async function scenarioAutoHeightClamp(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('auto-height-clamped', false, started.reason);
    return false;
  }
  await waitForWindow(cdp);
  // Move the window as low as it goes while its body is still short.
  await dragHeader(cdp, 0, 2000);
  const before = await windowState(cdp);
  let maxOverflow = 0;
  let state = before;
  let grew = false;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    state = await windowState(cdp);
    if (!state.count) break;
    maxOverflow = Math.max(
      maxOverflow,
      state.rect.bottom - state.viewport.height,
    );
    if (state.text.trim().length > before.text.trim().length) grew = true;
    if (state.status === 'complete') break;
    await sleep(80);
  }
  const chrome = await cdp.evaluate(
    '(() => {' +
      '  const read = (testId) => {' +
      '    const el = document.querySelector("[data-testid=" + testId + "]");' +
      '    if (!el) return null;' +
      '    const rect = el.getBoundingClientRect();' +
      '    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };' +
      '  };' +
      '  return { footer: read("translation-copy"), resize: read("translation-window-resize"), viewport: { width: window.innerWidth, height: window.innerHeight } };' +
      '})()',
  );
  const inside = (rect, viewport) =>
    Boolean(rect) &&
    rect.left >= -1 &&
    rect.top >= -1 &&
    rect.right <= viewport.width + 1 &&
    rect.bottom <= viewport.height + 1;
  const footerInside = inside(chrome.footer, chrome.viewport);
  const handleInside = inside(chrome.resize, chrome.viewport);
  const ok =
    before.count === 1 && grew && maxOverflow <= 1 && footerInside && handleInside;
  recorder.record(
    'auto-height-clamped',
    ok,
    'content ' + before.text.trim().length + ' -> ' + state.text.trim().length + ' chars while the window sat at y ' + round(before.rect.top) + '; max overflow ' + round(maxOverflow) + 'px; footer ' + (footerInside ? 'visible' : 'off-screen') + '; resize handle ' + (handleInside ? 'visible' : 'off-screen'),
  );
  if (state.count) {
    await cdp.screenshot(shots + '/' + documentName + '-auto-height.png');
  }
  await dismissWindow(cdp);
  return ok;
}

/** A size the reader drags out must survive the next translation's content. */
async function scenarioResizedSizeSurvives(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    recorder.record('resized-size-survives-translation', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  await dragTestId(cdp, 'translation-window-resize', 120, 80);
  await sleep(250);
  const resized = await windowState(cdp);
  const previousId = resized.translationId;
  // A pointer selection would first dismiss the transient window, so make the
  // next selection without a pointer-down and use the translate shortcut; the
  // new translation then replaces the content of the same resized window.
  await cdp.evaluate(
    '(() => {' +
      '  const page = document.querySelector("[data-page-index]");' +
      '  const spans = [...page.querySelectorAll(".textLayer span")].filter((span) => (span.textContent || "").trim().length > 20);' +
      '  const span = spans[Math.min(2, spans.length - 1)];' +
      '  if (!span || !span.firstChild) return false;' +
      '  const range = document.createRange();' +
      '  range.setStart(span.firstChild, 1);' +
      '  range.setEnd(span.firstChild, Math.min(12, span.firstChild.textContent.length));' +
      '  const selection = window.getSelection();' +
      '  selection.removeAllRanges();' +
      '  selection.addRange(range);' +
      '  document.dispatchEvent(new Event("selectionchange"));' +
      '  return true;' +
      '})()',
  );
  await sleep(400);
  await cdp.pressKey('E', { modifiers: 10, code: 'KeyE', keyCode: 69 }); // Ctrl+Shift+E
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const el = document.querySelector("[data-testid=translation-window]");' +
        '  return Boolean(el) && el.dataset.translationId !== ' + JSON.stringify(previousId) + ';' +
        '})()',
      15000,
      'the next translation to replace the content',
    );
  } catch (error) {
    // Reported by the assertion below.
  }
  await waitForTranslationText(cdp, 15000).catch(() => null);
  await sleep(250);
  const after = await windowState(cdp);
  const sameSize =
    Math.abs(after.rect.width - resized.rect.width) <= 1.5 &&
    Math.abs(after.rect.height - resized.rect.height) <= 1.5;
  const ok =
    after.count === 1 &&
    after.translationId !== previousId &&
    sameSize;
  recorder.record(
    'resized-size-survives-translation',
    ok,
    'resized to ' + round(resized.rect.width) + ' x ' + round(resized.rect.height) + '; next translation ' + (after.count ? round(after.rect.width) + ' x ' + round(after.rect.height) : 'missing') + ' at [' + (after.count ? Math.round(after.rect.left) + ', ' + Math.round(after.rect.top) : '?') + ']',
  );
  if (after.count) {
    await cdp.screenshot(shots + '/' + documentName + '-resized-next-translation.png');
  }
  await dismissWindow(cdp);
  return ok;
}

async function runDocument(cdp, document_) {
  documentName = document_.name;
  recorder.setPrefix(documentName);
  console.log('');
  console.log('=== ' + document_.name + ': ' + document_.url);
  await cdp.navigate(document_.url);
  await cdp.waitFor(READY, 60000, document_.name + ' page ready');
  await cdp.waitFor(
    'document.querySelector("[data-page-index] canvas")?.width > 0',
    30000,
    'reader canvas',
  );
  await sleep(1400);
  console.log('browser: ' + (await cdp.evaluate('navigator.userAgent')));
  const seeded = await cdp.evaluate(
    'window.localStorage.getItem("xpdf.preferences")',
  );
  recorder.record('mock-profile-seeded', Boolean(seeded), seeded ? 'localStorage profile available to the browser mock AI client' : 'preferences were not seeded');

  const steps = [
    () => scenarioOpens(cdp, SHOTS),
    () => scenarioFixedOnScroll(cdp),
    () => scenarioZoomKeeps(cdp),
    () => scenarioTransientOutsideClick(cdp),
    // The resize scenario pins before any geometry is remembered, then ends
    // that pin session; later scenarios still exercise remembered geometry.
    () => scenarioResize(cdp, SHOTS),
    () => scenarioPinned(cdp, SHOTS),
    () => scenarioPinInheritance(cdp, SHOTS),
    () => scenarioUnpin(cdp, SHOTS),
    () => scenarioCloseEndsPinMode(cdp),
    () => scenarioStopAndRetry(cdp, SHOTS),
    () => scenarioAutoHeightClamp(cdp, SHOTS),
    () => scenarioResizedSizeSurvives(cdp, SHOTS),
    () => scenarioAppResize(cdp),
    // Last: it changes a persisted preference (and reloads the page), which the
    // following document run deliberately starts from.
    () => scenarioFontSizeAdjust(cdp, SHOTS, document_.url),
  ];
  for (const step of steps) {
    try {
      const ok = await step();
      if (!ok) await dismissWindow(cdp);
    } catch (error) {
      recorder.record('scenario-exception', false, error.message);
      try {
        await dismissWindow(cdp);
      } catch (cleanupError) {
        // ignore cleanup failures
      }
    }
  }
  documentName = '';
  recorder.setPrefix('');
}

async function main() {
  rmSync(PROFILE_DIR, { recursive: true, force: true });
  const chrome = launchChrome({ port: PORT, userDataDir: PROFILE_DIR });
  let cdp = null;
  try {
    cdp = await Cdp.connect(PORT);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: MOCK_PROFILE_SCRIPT,
    });
    await cdp.setViewport(VIEWPORT.width, VIEWPORT.height);
    for (const document_ of DOCUMENTS) {
      try {
        await runDocument(cdp, document_);
      } catch (error) {
        recorder.record('document-run', false, error.message);
      }
    }
  } finally {
    cdp?.close();
    chrome.kill();
    await sleep(300);
  }

  const failed = recorder.results.filter((entry) => !entry.pass);
  console.log('');
  console.log(recorder.results.length - failed.length + '/' + recorder.results.length + ' scenarios passed');
  console.log('screenshots: ' + SHOTS);
  if (cdp && cdp.consoleLines.length > 0) {
    const exceptions = cdp.consoleLines.filter((line) => line.startsWith('[exception]'));
    if (exceptions.length > 0) {
      console.log('page exceptions:');
      for (const line of exceptions.slice(-10)) console.log('  ' + line);
    }
  }
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
