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
import { Cdp, launchChrome } from './cdp-client.mjs';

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

const PROFILE_SCRIPT =
  'try {' +
  '  var profile = { id: "mock-profile", name: "Mock DeepSeek", presetId: "deepseek", protocol: "openai-chat", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", customInstructions: "", createdAt: 0, updatedAt: 0 };' +
  '  localStorage.setItem("xpdf.preferences", JSON.stringify({ version: 1, data: { uiLanguage: "en", targetLanguage: "zh-CN", contextMode: "paragraph", activeProfileId: profile.id, profiles: [profile] } }));' +
  '} catch (error) { console.warn("preferences seed failed", error); }';

const CARD_STATE =
  '(() => {' +
  '  const el = document.querySelector("[data-testid=translation-card]");' +
  '  if (!el) return { count: 0, viewport: { width: window.innerWidth, height: window.innerHeight } };' +
  '  const rect = el.getBoundingClientRect();' +
  '  const body = el.querySelector("[data-testid=translation-body]");' +
  '  const header = el.querySelector("[data-testid=translation-window-header]");' +
  '  return {' +
  '    count: document.querySelectorAll("[data-testid=translation-card]").length,' +
  '    status: el.dataset.cardStatus || null,' +
  '    mode: el.dataset.cardMode || null,' +
  '    translationId: el.dataset.translationId || null,' +
  '    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },' +
  '    text: body ? body.textContent.trim() : "",' +
  '    headerText: header ? header.textContent.replace(/[ ]+/g, " ").trim() : "",' +
  '    viewport: { width: window.innerWidth, height: window.innerHeight }' +
  '  };' +
  '})()';

const ACTION_POINT =
  '(() => {' +
  '  const el = document.querySelector("[data-testid=selection-action] button");' +
  '  if (!el) return null;' +
  '  const rect = el.getBoundingClientRect();' +
  '  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2), left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };' +
  '})()';

const MEASURE_LINES =
  '(() => {' +
  '  const page = document.querySelector("[data-page-index]");' +
  '  if (!page) return null;' +
  '  const layer = page.querySelector(".textLayer");' +
  '  if (!layer) return null;' +
  '  const buckets = new Map();' +
  '  for (const span of layer.querySelectorAll("span")) {' +
  '    const rect = span.getBoundingClientRect();' +
  '    if (rect.width < 1 || rect.height < 1) continue;' +
  '    const key = Math.round(rect.top / 3);' +
  '    if (!buckets.has(key)) buckets.set(key, []);' +
  '    buckets.get(key).push({ rect: rect, text: span.textContent || "" });' +
  '  }' +
  '  const lines = Array.from(buckets.values()).map((items) => ({' +
  '    left: Math.min.apply(null, items.map((item) => item.rect.left)),' +
  '    right: Math.max.apply(null, items.map((item) => item.rect.right)),' +
  '    top: Math.min.apply(null, items.map((item) => item.rect.top)),' +
  '    bottom: Math.max.apply(null, items.map((item) => item.rect.bottom)),' +
  '    text: items.map((item) => item.text).join("").replace(/[ ]+/g, " ").trim()' +
  '  })).sort((a, b) => a.top - b.top);' +
  '  return { lines: lines, viewport: { width: window.innerWidth, height: window.innerHeight } };' +
  '})()';

const SCROLL_STATE =
  '(() => {' +
  '  const page = document.querySelector("[data-page-index]");' +
  '  const scroller = page ? page.closest(".overflow-auto") : null;' +
  '  if (!scroller) return null;' +
  '  return { top: scroller.scrollTop, left: scroller.scrollLeft };' +
  '})()';

const FREE_POINT =
  '(() => {' +
  '  const card = document.querySelector("[data-testid=translation-card]");' +
  '  const rect = card ? card.getBoundingClientRect() : null;' +
  '  const page = document.querySelector("[data-page-index]");' +
  '  const scroller = page ? page.closest(".overflow-auto") : null;' +
  '  if (!scroller) return null;' +
  '  const bounds = scroller.getBoundingClientRect();' +
  '  const usable = (x, y) => {' +
  '    if (x < 4 || y < 4 || x > window.innerWidth - 4 || y > window.innerHeight - 4) return false;' +
  '    if (rect && x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) return false;' +
  '    const el = document.elementFromPoint(x, y);' +
  '    if (!el) return false;' +
  '    if (el.closest("[data-testid=translation-card]")) return false;' +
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

const results = [];
let documentName = '';

function record(name, pass, detail) {
  const label = documentName ? documentName + ': ' + name : name;
  results.push({ name: label, pass: pass, detail: detail });
  console.log((pass ? 'PASS  ' : 'FAIL  ') + label + ' — ' + detail);
}

function skip(name, reason) {
  record(name, true, 'skipped: ' + reason);
}

function round(value) {
  return Math.round(value * 10) / 10;
}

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

async function cardState(cdp) {
  return cdp.evaluate(CARD_STATE);
}

async function waitForCard(cdp, timeoutMs) {
  await cdp.waitFor(
    'Boolean(document.querySelector("[data-testid=translation-card]"))',
    timeoutMs ?? 15000,
    'translation window',
  );
  return cardState(cdp);
}

async function waitForTranslationText(cdp, timeoutMs) {
  await cdp.waitFor(
    '(() => {' +
      '  const el = document.querySelector("[data-testid=translation-card]");' +
      '  if (!el) return false;' +
      '  const status = el.dataset.cardStatus;' +
      '  return (status === "streaming" || status === "complete") && Boolean(document.querySelector("[data-testid=translation-body]").textContent.trim());' +
      '})()',
    timeoutMs ?? 15000,
    'translation text',
  );
  return cardState(cdp);
}

async function waitForGone(cdp, selector, timeoutMs) {
  try {
    await cdp.waitFor(
      '!document.querySelector(' + JSON.stringify('[data-testid=' + selector + ']') + ')',
      timeoutMs ?? 4000,
      selector + ' gone',
    );
    return true;
  } catch (error) {
    return false;
  }
}

async function dismissCard(cdp) {
  const state = await cardState(cdp);
  if (!state.count) return;
  await cdp.evaluate(
    'document.querySelector("[data-testid=translation-close]")?.click()',
  );
  await waitForGone(cdp, 'translation-card', 4000);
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

async function selectLine(cdp) {
  const measured = await cdp.evaluate(MEASURE_LINES);
  if (!measured) return null;
  const state = await cardState(cdp);
  const excluded = state.count ? state.rect : null;
  const lines = measured.lines.filter((line) => {
    if (line.text.length < 20) return false;
    if (line.top < 150) return false;
    if (line.bottom > measured.viewport.height - 40) return false;
    if (line.right - line.left < 140) return false;
    if (excluded) {
      const clear =
        line.right < excluded.left - 8 ||
        line.left > excluded.right + 8 ||
        line.bottom < excluded.top - 8 ||
        line.top > excluded.bottom + 8;
      if (!clear) return false;
    }
    return true;
  });
  if (lines.length === 0) return null;
  const line = lines[Math.min(1, lines.length - 1)];
  const y = Math.round((line.top + line.bottom) / 2);
  const startX = Math.round(line.left + 4);
  const endX = Math.round(line.left + (line.right - line.left) * 0.7);
  await cdp.hover(startX, y);
  await cdp.press(startX, y);
  await sleep(70);
  const steps = 7;
  for (let index = 1; index <= steps; index += 1) {
    await cdp.move(
      Math.round(startX + ((endX - startX) * index) / steps),
      y,
    );
    await sleep(25);
  }
  await cdp.release(endX, y);
  await sleep(180);
  try {
    await cdp.waitFor(
      'Boolean(document.querySelector("[data-testid=selection-action] button"))',
      6000,
      'selection action',
    );
  } catch (error) {
    return null;
  }
  return line;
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
  const card = await waitForCard(cdp);
  return { ok: true, action: action, card: card };
}

async function outsidePoint(cdp) {
  const point = await cdp.evaluate(FREE_POINT);
  if (!point) return null;
  return point;
}

async function scenarioOpens(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    record('window-opens-near-action', false, started.reason);
    return false;
  }
  const state = await waitForTranslationText(cdp);
  const inside = insideViewport(state.rect, state.viewport);
  const belowOrAbove =
    state.rect.bottom <= started.action.top - 2 ||
    state.rect.top >= started.action.bottom - 2;
  const ok =
    started.card.count === 1 &&
    state.mode === 'transient' &&
    inside &&
    belowOrAbove;
  record(
    'window-opens-near-action',
    ok,
    'action ' + describeRect(started.action) + ', window ' + describeRect(state.rect) + ', mode ' + state.mode + ', status ' + state.status + ', inside app window ' + inside,
  );
  await cdp.screenshot(shots + '/' + documentName + '-transient.png');
  return true;
}

async function scenarioFixedOnScroll(cdp) {
  const before = await cardState(cdp);
  if (!before.count) {
    record('window-fixed-on-scroll', false, 'no window to scroll under');
    return false;
  }
  const point = await outsidePoint(cdp);
  const scrollerBefore = await cdp.evaluate(SCROLL_STATE);
  if (!point) {
    record('window-fixed-on-scroll', false, 'no scroll point outside the window');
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
  const after = await cardState(cdp);
  const ok =
    scrolled && after.count === 1 && samePosition(before.rect, after.rect);
  record(
    'window-fixed-on-scroll',
    ok,
    'scrollTop ' + (scrollerBefore ? scrollerBefore.top : '?') + ' -> ' + JSON.stringify(await cdp.evaluate(SCROLL_STATE)) + '; window ' + describeRect(before.rect) + ' -> ' + describeRect(after.rect) + ' (auto height may grow with content)',
  );
  return ok;
}

async function scenarioZoomKeeps(cdp) {
  const before = await cardState(cdp);
  if (!before.count) {
    record('zoom-keeps-window', false, 'no window before zoom');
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
  const after = await cardState(cdp);
  const ok = zoomed && after.count === 1 && samePosition(before.rect, after.rect);
  record(
    'zoom-keeps-window',
    ok,
    'zoom ' + (zoomed ? 'applied' : 'not applied') + '; window ' + describeRect(before.rect) + ' -> ' + describeRect(after.rect) + ', mode ' + after.mode,
  );
  return ok;
}

async function scenarioTransientOutsideClick(cdp) {
  const before = await cardState(cdp);
  if (!before.count || before.mode !== 'transient') {
    record('transient-outside-click', false, 'no transient window to dismiss');
    return false;
  }
  const point = await outsidePoint(cdp);
  if (!point) {
    record('transient-outside-click', false, 'no outside point found');
    return false;
  }
  await cdp.click(point.x, point.y);
  const gone = await waitForGone(cdp, 'translation-card', 4000);
  record(
    'transient-outside-click',
    gone,
    'outside pointer-down at (' + point.x + ', ' + point.y + '); window ' + (gone ? 'dismissed' : 'still present'),
  );
  return gone;
}

async function scenarioPinned(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    record('pinned-ignores-outside-and-escape', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const pinnedClick = await clickTestId(cdp, 'translation-pin');
  let pinned = null;
  try {
    pinned = await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-card]"); return el ? el.dataset.cardMode === "pinned" : false; })()',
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
  const afterOutside = await cardState(cdp);
  await cdp.pressKey('Escape');
  await sleep(400);
  const afterEscape = await cardState(cdp);
  const ok =
    pinnedClick &&
    afterOutside.count === 1 &&
    afterOutside.mode === 'pinned' &&
    afterEscape.count === 1 &&
    afterEscape.mode === 'pinned';
  record(
    'pinned-ignores-outside-and-escape',
    ok,
    'pin clicked ' + pinnedClick + '; outside click -> ' + (afterOutside.count ? afterOutside.mode : 'dismissed') + '; Escape -> ' + (afterEscape.count ? afterEscape.mode : 'dismissed'),
  );
  await cdp.screenshot(shots + '/' + documentName + '-pinned.png');
  return ok;
}

async function scenarioPinInheritance(cdp, shots) {
  const beforePin = await cardState(cdp);
  if (!beforePin.count || beforePin.mode !== 'pinned') {
    record('pin-inherits-translation', false, 'window is not pinned');
    return false;
  }
  // Give the next selection room: move the pinned stage away from the text.
  await dragHeader(cdp, -300, 60);
  const moved = await cardState(cdp);
  if (!moved.count) {
    record('pin-inherits-translation', false, 'could not move the pinned window');
    return false;
  }
  const firstId = moved.translationId;
  const textBefore = moved.text;
  const line = await selectLine(cdp);
  if (!line) {
    record('pin-inherits-translation', false, 'no selectable line clear of the pinned window');
    return false;
  }
  await clickAction(cdp);
  try {
    await cdp.waitFor(
      '(() => {' +
        '  const el = document.querySelector("[data-testid=translation-card]");' +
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
  const after = await cardState(cdp);
  const textChanged = Boolean(inherited) && after.text !== textBefore;
  const ok =
    after.count === 1 &&
    after.mode === 'pinned' &&
    samePosition(after.rect, moved.rect) &&
    textChanged;
  record(
    'pin-inherits-translation',
    ok,
    'window count ' + after.count + ', mode ' + after.mode + ', geometry ' + describeRect(moved.rect) + ' -> ' + describeRect(after.rect) + ', content ' + (textChanged ? 'replaced' : 'unchanged'),
  );
  await cdp.screenshot(shots + '/' + documentName + '-pinned-inherited.png');
  return ok;
}

async function scenarioUnpin(cdp, shots) {
  const before = await cardState(cdp);
  if (!before.count || before.mode !== 'pinned') {
    record('unpin-keeps-geometry', false, 'window is not pinned');
    return false;
  }
  await dragHeader(cdp, 40, 30);
  const moved = await cardState(cdp);
  const unpinClick = await clickTestId(cdp, 'translation-pin');
  let unpinned = false;
  try {
    await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-card]"); return el ? el.dataset.cardMode === "transient" : false; })()',
      4000,
      'transient mode',
    );
    unpinned = true;
  } catch (error) {
    unpinned = false;
  }
  await sleep(250);
  const after = await cardState(cdp);
  const ok =
    unpinClick &&
    unpinned &&
    after.count === 1 &&
    after.mode === 'transient' &&
    sameRect(moved.rect, after.rect);
  record(
    'unpin-keeps-geometry',
    ok,
    'Unpin clicked ' + unpinClick + '; mode ' + after.mode + '; geometry ' + describeRect(moved.rect) + ' -> ' + describeRect(after.rect),
  );
  await cdp.screenshot(shots + '/' + documentName + '-unpinned.png');
  const point = await outsidePoint(cdp);
  if (point) await cdp.click(point.x, point.y);
  const gone = await waitForGone(cdp, 'translation-card', 4000);
  record(
    'unpinned-transient-dismisses',
    gone,
    'outside pointer-down after unpin; window ' + (gone ? 'dismissed' : 'still present'),
  );
  return ok && gone;
}

async function scenarioCloseEndsPinMode(cdp) {
  const started = await translate(cdp);
  if (!started.ok) {
    record('close-ends-pin-mode', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  await clickTestId(cdp, 'translation-pin');
  await sleep(300);
  const pinned = await cardState(cdp);
  const closeClick = await clickTestId(cdp, 'translation-close');
  const gone = await waitForGone(cdp, 'translation-card', 4000);
  const reopened = await translate(cdp);
  const reopenedState = reopened.ok ? await cardState(cdp) : null;
  const ok =
    pinned.mode === 'pinned' &&
    closeClick &&
    gone &&
    Boolean(reopenedState) &&
    reopenedState.count === 1 &&
    reopenedState.mode === 'transient';
  record(
    'close-ends-pin-mode',
    ok,
    'pinned close ' + (gone ? 'closed the window' : 'did not close') + '; next translation opened ' + (reopenedState ? reopenedState.mode : 'nothing'),
  );
  if (reopenedState && reopenedState.count) await dismissCard(cdp);
  return ok;
}

async function scenarioStopAndRetry(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    record('stop-keeps-partial-and-retry', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const streaming = await cardState(cdp);
  const stopClick = await clickTestId(cdp, 'translation-stop');
  let stopped = null;
  try {
    await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-card]"); return el ? el.dataset.cardStatus === "stopped" : false; })()',
      5000,
      'stopped status',
    );
    stopped = await cardState(cdp);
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
  record(
    'stop-keeps-partial-and-retry',
    okStop,
    'Stop clicked ' + stopClick + '; status ' + (stopped ? stopped.status : 'missing') + '; partial ' + (stopped ? stopped.text.trim().length : 0) + ' chars; Retry ' + (retryVisible ? 'visible' : 'missing'),
  );
  if (stopped) await cdp.screenshot(shots + '/' + documentName + '-stopped.png');
  if (!okStop) {
    await dismissCard(cdp);
    return false;
  }
  const retryClick = await clickTestId(cdp, 'translation-retry');
  let retried = false;
  try {
    await cdp.waitFor(
      '(() => { const el = document.querySelector("[data-testid=translation-card]"); if (!el) return false; const status = el.dataset.cardStatus; return status === "requesting" || status === "streaming" || status === "complete"; })()',
      6000,
      'retried status',
    );
    retried = true;
  } catch (error) {
    retried = false;
  }
  await sleep(200);
  const after = await cardState(cdp);
  const ok =
    retryClick &&
    retried &&
    after.count === 1 &&
    after.status !== 'stopped' &&
    samePosition(after.rect, streaming.rect);
  record(
    'retry-keeps-geometry',
    ok,
    'Retry clicked ' + retryClick + '; status ' + after.status + '; geometry ' + describeRect(streaming.rect) + ' -> ' + describeRect(after.rect),
  );
  await dismissCard(cdp);
  return ok;
}

async function scenarioResize(cdp, shots) {
  const started = await translate(cdp);
  if (!started.ok) {
    record('resize-clamps', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const before = await cardState(cdp);
  await dragTestId(cdp, 'translation-window-resize', 120, 80);
  await sleep(250);
  const grown = await cardState(cdp);
  const grew =
    grown.count === 1 &&
    grown.rect.width > before.rect.width + 80 &&
    grown.rect.height > before.rect.height + 40 &&
    samePosition(grown.rect, before.rect);
  await clickTestId(cdp, 'translation-pin');
  await sleep(300);
  const pinned = await cardState(cdp);
  const pinKeptSize =
    pinned.mode === 'pinned' && sameRect(pinned.rect, grown.rect);
  await dragHeader(cdp, 2000, 2000);
  const dragged = await cardState(cdp);
  const dragInside =
    dragged.count === 1 && insideViewport(dragged.rect, dragged.viewport);
  await dragTestId(cdp, 'translation-window-resize', 2000, 2000);
  await sleep(350);
  const clamped = await cardState(cdp);
  const inside = clamped.count === 1 && insideViewport(clamped.rect, clamped.viewport);
  const ok = grew && pinKeptSize && dragInside && inside;
  record(
    'resize-clamps',
    ok,
    'grew ' + describeRect(before.rect) + ' -> ' + describeRect(grown.rect) + ' (' + grew + '); pinned kept size ' + pinKeptSize + '; drag to the edge -> ' + describeRect(dragged.rect) + ' inside ' + dragInside + '; resize to the edge -> ' + describeRect(clamped.rect) + ' inside ' + inside,
  );
  await cdp.screenshot(shots + '/' + documentName + '-resized.png');
  await dismissCard(cdp);
  return ok;
}

async function scenarioAppResize(cdp) {
  const started = await translate(cdp);
  if (!started.ok) {
    record('app-resize-keeps-window', false, started.reason);
    return false;
  }
  await waitForTranslationText(cdp);
  const before = await cardState(cdp);
  await cdp.setViewport(1120, 760);
  await sleep(700);
  const after = await cardState(cdp);
  const inside = after.count === 1 && insideViewport(after.rect, after.viewport);
  await cdp.setViewport(VIEWPORT.width, VIEWPORT.height);
  await sleep(400);
  const restored = await cardState(cdp);
  const ok =
    after.count === 1 && inside && restored.count === 1 && insideViewport(restored.rect, restored.viewport);
  record(
    'app-resize-keeps-window',
    ok,
    'window ' + describeRect(before.rect) + ' -> ' + (after.count ? describeRect(after.rect) : 'gone') + ' after app resize; inside ' + inside + '; after restore ' + (restored.count ? describeRect(restored.rect) : 'gone'),
  );
  await dismissCard(cdp);
  return ok;
}

async function runDocument(cdp, document_) {
  documentName = document_.name;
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
  record('mock-profile-seeded', Boolean(seeded), seeded ? 'localStorage profile available to the browser mock AI client' : 'preferences were not seeded');

  const steps = [
    () => scenarioOpens(cdp, SHOTS),
    () => scenarioFixedOnScroll(cdp),
    () => scenarioZoomKeeps(cdp),
    () => scenarioTransientOutsideClick(cdp),
    () => scenarioPinned(cdp, SHOTS),
    () => scenarioPinInheritance(cdp, SHOTS),
    () => scenarioUnpin(cdp, SHOTS),
    () => scenarioCloseEndsPinMode(cdp),
    () => scenarioStopAndRetry(cdp, SHOTS),
    () => scenarioResize(cdp, SHOTS),
    () => scenarioAppResize(cdp),
  ];
  for (const step of steps) {
    try {
      const ok = await step();
      if (!ok) await dismissCard(cdp);
    } catch (error) {
      record('scenario-exception', false, error.message);
      try {
        await dismissCard(cdp);
      } catch (cleanupError) {
        // ignore cleanup failures
      }
    }
  }
  documentName = '';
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
      source: PROFILE_SCRIPT,
    });
    await cdp.setViewport(VIEWPORT.width, VIEWPORT.height);
    for (const document_ of DOCUMENTS) {
      try {
        await runDocument(cdp, document_);
      } catch (error) {
        record('document-run', false, error.message);
      }
    }
  } finally {
    cdp?.close();
    chrome.kill();
    await sleep(300);
  }

  const failed = results.filter((entry) => !entry.pass);
  console.log('');
  console.log(results.length - failed.length + '/' + results.length + ' scenarios passed');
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
