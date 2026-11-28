// Review walkthrough for the selection action and the floating translation
// window, driven through the shared Chrome DevTools Protocol client.
//
// A dev server must already be running (Vite binds ::1 on this host, so probe
// http://localhost:5173/):
//   node node_modules/vite/bin/vite.js --port 5173
// then:
//   node tools/ui-capture.mjs                  # or: pnpm capture:ui
//
// The browser build runs against the deterministic mock AI client. A mock
// OpenAI-chat profile is seeded into localStorage before the app loads, and the
// dev demo state (Settings -> General) forces slow streams and errors.
//
// Review inventory (screenshots land in .screenshots/, gitignored):
//   01-home.png                      configured home, seeded mock profile
//   02-reader.png                    sample document open
//   03-selection-action-end.png      Translate at the selection end
//   04-selection-action-scrolled.png action kept (and re-clamped) while scrolling
//   05-transient-requesting.png      transient window, requesting
//   06-transient-streaming.png       transient window, token-by-token streaming
//   07-transient-stopped.png         Stop keeps the partial text with Retry
//   08-transient-complete.png        complete translation
//   09-pinned.png                    pinned stage
//   10-pinned-reused.png             second translation in the same pinned stage
//   11-unpinned.png                  Unpin returns to transient at the same geometry
//   12-settings-pinned-hidden.png    pinned stage hidden on Settings
//   13-reader-pinned-restored.png    pinned stage restored on returning to the reader
//   14-window-closed.png             closed window (pin mode ended)
//   15-transient-error.png           transient window in the error state
//   16-settings-ai.png               settings: AI providers
//   17-settings-general.png          settings: General (demo state control)
//   18-reader-long.png               long document (40 pages)
//
// Env: XPDF_URL (app URL), XPDF_CDP_PORT (default 9351), XPDF_SHOTS,
//      XPDF_PROFILE, XPDF_CDP_EXTERNAL=1, CHROME_PATH.
import { setTimeout as sleep } from 'node:timers/promises';
import { join, resolve } from 'node:path';
import { Cdp, launchChrome } from './cdp-client.mjs';

const APP_URL = process.env.XPDF_URL ?? 'http://localhost:5173';
const OUT_DIR = resolve(process.env.XPDF_SHOTS ?? '../.screenshots');
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9351);
const EXTERNAL = process.env.XPDF_CDP_EXTERNAL === '1';
const USER_DATA_DIR = resolve(process.env.XPDF_PROFILE ?? '.chrome-temp-capture');
const VIEWPORT = { width: 1280, height: 900 };

const PROFILE_SCRIPT =
  'try {' +
  '  var profile = { id: "mock-profile", name: "Mock DeepSeek", presetId: "deepseek", protocol: "openai-chat", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", customInstructions: "", createdAt: 0, updatedAt: 0 };' +
  '  localStorage.setItem("xpdf.preferences", JSON.stringify({ version: 1, data: { uiLanguage: "en", targetLanguage: "zh-CN", contextMode: "paragraph", activeProfileId: profile.id, profiles: [profile] } }));' +
  '} catch (error) { console.warn("preferences seed failed", error); }';

const READY =
  "document.querySelectorAll('[data-page-index=\"0\"] .textLayer span').length > 8";

const CARD_STATE =
  "(() => {" +
  "  const el = document.querySelector('[data-testid=translation-card]');" +
  "  if (!el) return { count: 0, viewport: { width: window.innerWidth, height: window.innerHeight } };" +
  "  const body = el.querySelector('[data-testid=translation-body]');" +
  "  const rect = el.getBoundingClientRect();" +
  "  return {" +
  "    count: document.querySelectorAll('[data-testid=translation-card]').length," +
  "    status: el.dataset.cardStatus || null," +
  "    mode: el.dataset.cardMode || null," +
  "    translationId: el.dataset.translationId || null," +
  "    text: body ? body.textContent.trim() : ''," +
  "    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }," +
  "    viewport: { width: window.innerWidth, height: window.innerHeight }" +
  "  };" +
  "})()";

const ACTION =
  "(() => {" +
  "  const el = document.querySelector('[data-testid=selection-action]');" +
  "  if (!el) return null;" +
  "  const rect = el.getBoundingClientRect();" +
  "  return {" +
  "    side: el.dataset.side || null," +
  "    label: (el.querySelector('button') ? el.querySelector('button').textContent.trim() : '')," +
  "    left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom," +
  "    width: rect.width, height: rect.height" +
  "  };" +
  "})()";

const SELECTION =
  "(() => {" +
  "  const sel = window.getSelection();" +
  "  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return { len: 0 };" +
  "  return { len: sel.toString().trim().length };" +
  "})()";

const MEASURE_LINES =
  "(() => {" +
  "  const page = document.querySelector('[data-page-index=\"0\"]');" +
  "  if (!page) return null;" +
  "  const layer = page.querySelector('.textLayer');" +
  "  if (!layer) return null;" +
  "  const buckets = new Map();" +
  "  for (const span of layer.querySelectorAll('span')) {" +
  "    const rect = span.getBoundingClientRect();" +
  "    if (rect.width < 1 || rect.height < 1) continue;" +
  "    const key = Math.round(rect.top / 3);" +
  "    if (!buckets.has(key)) buckets.set(key, []);" +
  "    buckets.get(key).push({ rect: rect, text: span.textContent || '' });" +
  "  }" +
  "  const lines = Array.from(buckets.values()).map((items) => ({" +
  "    left: Math.min.apply(null, items.map((item) => item.rect.left))," +
  "    right: Math.max.apply(null, items.map((item) => item.rect.right))," +
  "    top: Math.min.apply(null, items.map((item) => item.rect.top))," +
  "    bottom: Math.max.apply(null, items.map((item) => item.rect.bottom))," +
  "    text: items.map((item) => item.text).join('').replace(/[ ]+/g, ' ').trim()" +
  "  })).sort((a, b) => a.top - b.top);" +
  "  const pageRect = page.getBoundingClientRect();" +
  "  return {" +
  "    lines: lines," +
  "    page: { left: pageRect.left, top: pageRect.top, right: pageRect.right, bottom: pageRect.bottom }," +
  "    viewport: { width: window.innerWidth, height: window.innerHeight }" +
  "  };" +
  "})()";

const SCROLL_STATE =
  "(() => {" +
  "  const page = document.querySelector('[data-page-index=\"0\"]');" +
  "  const scroller = page ? page.closest('.overflow-auto') : null;" +
  "  if (!scroller) return null;" +
  "  return { top: scroller.scrollTop, left: scroller.scrollLeft };" +
  "})()";

const SCROLL_POINT =
  "(() => {" +
  "  const page = document.querySelector('[data-page-index=\"0\"]');" +
  "  const scroller = page ? page.closest('.overflow-auto') : null;" +
  "  if (!scroller) return null;" +
  "  const rect = scroller.getBoundingClientRect();" +
  "  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + Math.min(240, rect.height * 0.4)) };" +
  "})()";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function shot(cdp, name) {
  console.log('screenshot:', await cdp.screenshot(join(OUT_DIR, name)));
}

async function cardState(cdp) {
  return cdp.evaluate(CARD_STATE);
}

async function waitForCard(cdp, timeoutMs) {
  await cdp.waitFor(
    "Boolean(document.querySelector('[data-testid=translation-card]'))",
    timeoutMs ?? 15000,
    'translation window',
  );
  return cardState(cdp);
}

async function waitForStatus(cdp, status, timeoutMs) {
  await cdp.waitFor(
    "(() => {" +
      "  const el = document.querySelector('[data-testid=translation-card]');" +
      "  return Boolean(el) && el.dataset.cardStatus === " + JSON.stringify(status) + ";" +
      "})()",
    timeoutMs ?? 30000,
    'translation status ' + status,
  );
  return cardState(cdp);
}

async function waitForMode(cdp, mode, timeoutMs) {
  await cdp.waitFor(
    "(() => {" +
      "  const el = document.querySelector('[data-testid=translation-card]');" +
      "  return Boolean(el) && el.dataset.cardMode === " + JSON.stringify(mode) + ";" +
      "})()",
    timeoutMs ?? 6000,
    'translation mode ' + mode,
  );
  return cardState(cdp);
}

async function waitForTranslationText(cdp, timeoutMs) {
  await cdp.waitFor(
    "(() => {" +
      "  const el = document.querySelector('[data-testid=translation-card]');" +
      "  if (!el) return false;" +
      "  const status = el.dataset.cardStatus;" +
      "  if (status !== 'streaming' && status !== 'complete') return false;" +
      "  const body = document.querySelector('[data-testid=translation-body]');" +
      "  return Boolean(body) && body.textContent.trim().length > 8;" +
      "})()",
    timeoutMs ?? 20000,
    'translation text',
  );
  return cardState(cdp);
}

async function waitForGone(cdp, testId, timeoutMs) {
  try {
    await cdp.waitFor(
      "!document.querySelector('[data-testid=" + testId + "]')",
      timeoutMs ?? 6000,
      testId + ' gone',
    );
    return true;
  } catch {
    return false;
  }
}

async function clickTestId(cdp, testId) {
  const clicked = await cdp.evaluate(
    "(() => {" +
      "  const el = document.querySelector('[data-testid=" + JSON.stringify(testId) + "]');" +
      "  if (!el) return false;" +
      "  el.click();" +
      "  return true;" +
      "})()",
  );
  return clicked;
}

async function clickAction(cdp) {
  const action = await cdp.evaluate(ACTION);
  if (!action) return false;
  await cdp.click(
    Math.round(action.left + action.width / 2),
    Math.round(action.top + action.height / 2),
  );
  return true;
}

async function waitForAction(cdp, timeoutMs) {
  await cdp.waitFor(
    "Boolean(document.querySelector('[data-testid=selection-action] button'))",
    timeoutMs ?? 10000,
    'selection action',
  );
  return cdp.evaluate(ACTION);
}

async function clickHeaderButton(cdp, label) {
  return cdp.evaluate(
    "(() => {" +
      "  const header = document.querySelector('header');" +
      "  if (!header) return false;" +
      "  const button = Array.from(header.querySelectorAll('button')).find((el) => (el.textContent || '').trim() === " + JSON.stringify(label) + ");" +
      "  if (!button) return false;" +
      "  button.click();" +
      "  return true;" +
      "})()",
  );
}

async function clickButton(cdp, label) {
  return cdp.evaluate(
    "(() => {" +
      "  const button = Array.from(document.querySelectorAll('button')).find((el) => (el.textContent || '').trim() === " + JSON.stringify(label) + ");" +
      "  if (!button) return false;" +
      "  button.click();" +
      "  return true;" +
      "})()",
  );
}

async function goHome(cdp) {
  await cdp.evaluate("document.querySelector('header button') ? document.querySelector('header button').click() : false");
  await cdp.waitFor(
    "document.body.innerText.includes('Continue reading') || document.body.innerText.includes('No document open yet')",
    10000,
    'home',
  );
  await sleep(400);
}

async function goSettings(cdp) {
  const clicked = await clickHeaderButton(cdp, 'Settings');
  assert(clicked, 'Settings button not found');
  await cdp.waitFor(
    "document.body.innerText.includes('Back to reading')",
    10000,
    'settings',
  );
  await sleep(400);
}

async function leaveSettings(cdp) {
  const clicked = await clickButton(cdp, 'Back to reading');
  assert(clicked, 'Back to reading button not found');
  await sleep(600);
}

async function clickNav(cdp, label) {
  const clicked = await clickButton(cdp, label);
  assert(clicked, 'settings tab not found: ' + label);
  await sleep(400);
}

async function setDemoState(cdp, state) {
  await goSettings(cdp);
  await clickNav(cdp, 'General');
  await cdp.waitFor(
    "Boolean(Array.from(document.querySelectorAll('select')).find((el) => Array.from(el.options).some((option) => option.value === " + JSON.stringify(state) + ")))",
    10000,
    'demo state control',
  );
  const applied = await cdp.evaluate(
    "(() => {" +
      "  const select = Array.from(document.querySelectorAll('select')).find((el) => Array.from(el.options).some((option) => option.value === " + JSON.stringify(state) + "));" +
      "  if (!select) return null;" +
      "  select.value = " + JSON.stringify(state) + ";" +
      "  select.dispatchEvent(new Event('change', { bubbles: true }));" +
      "  return select.value;" +
      "})()",
  );
  await sleep(300);
  await leaveSettings(cdp);
  return applied;
}

async function openSample(cdp, title) {
  const clicked = await cdp.evaluate(
    "(() => {" +
      "  const button = Array.from(document.querySelectorAll('button')).find((el) => (el.textContent || '').includes(" + JSON.stringify(title) + "));" +
      "  if (!button) return false;" +
      "  button.click();" +
      "  return true;" +
      "})()",
  );
  assert(clicked, 'sample button not found: ' + title);
  await cdp.waitFor(READY, 60000, 'reader text layer');
  await cdp.waitFor(
    "document.querySelector('[data-page-index=\"0\"] canvas') && document.querySelector('[data-page-index=\"0\"] canvas').width > 0",
    30000,
    'reader canvas',
  );
  await sleep(1400);
}

async function dragAcrossLines(cdp, options) {
  const opts = options || {};
  const offset = opts.offset ?? 1;
  const span = opts.span ?? 2;
  const endFraction = opts.endFraction ?? 0.55;
  const measured = await cdp.evaluate(MEASURE_LINES);
  if (!measured) return null;
  const top = Math.max(measured.page.top, 0);
  const bottom = Math.min(measured.page.bottom, measured.viewport.height);
  const visible = measured.lines.filter(
    (line) => line.top > top + 50 && line.bottom < bottom - 120 && line.text.length > 12,
  );
  const candidates = visible.filter((line, index) => index + span < visible.length);
  if (candidates.length === 0) return null;
  const fromLine = candidates[Math.min(offset, candidates.length - 1)];
  const fromIndex = visible.indexOf(fromLine);
  const toLine = visible[Math.min(fromIndex + span, visible.length - 1)];
  const startX = Math.round(fromLine.left + 12);
  const startY = Math.round((fromLine.top + fromLine.bottom) / 2);
  const endX = Math.round(toLine.left + Math.max(24, (toLine.right - toLine.left) * endFraction));
  const endY = Math.round((toLine.top + toLine.bottom) / 2);
  await cdp.hover(startX, startY);
  await cdp.press(startX, startY);
  await sleep(60);
  const steps = 16;
  for (let index = 1; index <= steps; index += 1) {
    await cdp.move(
      Math.round(startX + ((endX - startX) * index) / steps),
      Math.round(startY + ((endY - startY) * index) / steps),
    );
    await sleep(20);
  }
  await sleep(80);
  await cdp.release(endX, endY);
  await sleep(150);
  return { fromLine: fromLine, toLine: toLine };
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
    if (!excluded) return true;
    return (
      line.right < excluded.left - 8 ||
      line.left > excluded.right + 8 ||
      line.bottom < excluded.top - 8 ||
      line.top > excluded.bottom + 8
    );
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
    await cdp.move(Math.round(startX + ((endX - startX) * index) / steps), y);
    await sleep(25);
  }
  await cdp.release(endX, y);
  await sleep(200);
  try {
    await waitForAction(cdp, 6000);
  } catch {
    return null;
  }
  return line;
}

async function main() {
  let chrome = null;
  let cdp = null;
  if (!EXTERNAL) {
    chrome = launchChrome({ port: PORT, userDataDir: USER_DATA_DIR });
  }

  try {
    cdp = await Cdp.connect(PORT);
    cdp.on('Runtime.exceptionThrown', (params) => {
      console.error('page exception:', params.exceptionDetails?.text);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: PROFILE_SCRIPT,
    });
    await cdp.setViewport(VIEWPORT.width, VIEWPORT.height);

    await cdp.navigate(APP_URL + '/');
    await cdp.waitFor(
      "document.body && document.body.innerText.includes('AI is ready')",
      20000,
      'configured home',
    );
    await sleep(700);
    await shot(cdp, '01-home.png');

    const slow = await setDemoState(cdp, 'slow');
    assert(slow === 'slow', 'slow demo state was not applied');
    await openSample(cdp, 'Reading with AI');
    await shot(cdp, '02-reader.png');

    const dragged = await dragAcrossLines(cdp, { offset: 1, span: 2 });
    assert(dragged, 'could not drag a multi-line selection');
    const actionAtEnd = await waitForAction(cdp);
    assert(actionAtEnd && actionAtEnd.side === 'below', 'action did not appear below the selection end');
    await shot(cdp, '03-selection-action-end.png');

    const point = await cdp.evaluate(SCROLL_POINT);
    assert(point, 'no reader scroll point');
    for (let index = 0; index < 4; index += 1) {
      await cdp.wheel(point.x, point.y, 200);
      await sleep(90);
    }
    await cdp.waitFor(
      "(() => { const page = document.querySelector('[data-page-index=\"0\"]'); const scroller = page ? page.closest('.overflow-auto') : null; return Boolean(scroller) && scroller.scrollTop > 300; })()",
      6000,
      'reader scrolled',
    );
    await sleep(400);
    const actionAfterScroll = await cdp.evaluate(ACTION);
    assert(actionAfterScroll, 'selection action disappeared while scrolling');
    const selectionAfterScroll = await cdp.evaluate(SELECTION);
    assert(selectionAfterScroll.len > 0, 'selection disappeared while scrolling');
    await shot(cdp, '04-selection-action-scrolled.png');

    const clicked = await clickAction(cdp);
    assert(clicked, 'selection action could not be clicked');
    const requesting = await waitForCard(cdp);
    await shot(cdp, '05-transient-requesting.png');
    if (requesting.status !== 'requesting') {
      console.warn('requesting screenshot captured status ' + requesting.status);
    }

    await waitForTranslationText(cdp);
    await sleep(300);
    await shot(cdp, '06-transient-streaming.png');

    assert(await clickTestId(cdp, 'translation-stop'), 'Stop not found');
    await waitForStatus(cdp, 'stopped', 8000);
    await sleep(250);
    await shot(cdp, '07-transient-stopped.png');

    assert(await clickTestId(cdp, 'translation-retry'), 'Retry not found');
    await waitForStatus(cdp, 'complete', 90000);
    await sleep(400);
    await shot(cdp, '08-transient-complete.png');

    assert(await clickTestId(cdp, 'translation-pin'), 'Pin not found');
    await waitForMode(cdp, 'pinned', 6000);
    await sleep(300);
    await shot(cdp, '09-pinned.png');

    const firstPinned = await cardState(cdp);
    const secondLine = await selectLine(cdp);
    assert(secondLine, 'no selectable line clear of the pinned stage');
    assert(await clickAction(cdp), 'second selection action could not be clicked');
    await cdp.waitFor(
      "(() => { const el = document.querySelector('[data-testid=translation-card]'); return Boolean(el) && el.dataset.translationId !== " + JSON.stringify(firstPinned.translationId) + "; })()",
      15000,
      'second translation in the pinned stage',
    );
    await waitForTranslationText(cdp);
    await sleep(300);
    await shot(cdp, '10-pinned-reused.png');

    assert(await clickTestId(cdp, 'translation-pin'), 'Unpin not found');
    await waitForMode(cdp, 'transient', 6000);
    await sleep(300);
    await shot(cdp, '11-unpinned.png');

    assert(await clickTestId(cdp, 'translation-pin'), 'Pin not found for route check');
    await waitForMode(cdp, 'pinned', 6000);
    await goSettings(cdp);
    assert(await waitForGone(cdp, 'translation-card', 8000), 'pinned stage stayed visible on Settings');
    await sleep(300);
    await shot(cdp, '12-settings-pinned-hidden.png');
    await leaveSettings(cdp);
    await waitForCard(cdp, 10000);
    await sleep(300);
    await shot(cdp, '13-reader-pinned-restored.png');

    await goHome(cdp);
    assert(await waitForGone(cdp, 'translation-card', 8000), 'pinned stage stayed visible on Home');
    await sleep(300);
    await shot(cdp, '12b-home-pinned-hidden.png');
    const reopened = await cdp.evaluate(
      "(() => {" +
        "  const button = Array.from(document.querySelectorAll('button')).find((el) => (el.textContent || '').includes('Reading with AI'));" +
        "  if (!button) return false;" +
        "  button.click();" +
        "  return true;" +
        "})()",
    );
    assert(reopened, 'could not return to the reader from Home');
    await cdp.waitFor(
      "document.querySelector('[data-page-index=\"0\"] .textLayer span') !== null",
      30000,
      'reader restored from Home',
    );
    await waitForCard(cdp, 10000);
    await sleep(300);
    await shot(cdp, '13b-reader-pinned-restored-from-home.png');

    assert(await clickTestId(cdp, 'translation-close'), 'Close not found');
    assert(await waitForGone(cdp, 'translation-card', 8000), 'window did not close');
    await sleep(300);
    await shot(cdp, '14-window-closed.png');

    const errorDemo = await setDemoState(cdp, 'auth-error');
    assert(errorDemo === 'auth-error', 'auth-error demo state was not applied');
    const errorLine = await selectLine(cdp);
    assert(errorLine, 'no selectable line for the error state');
    assert(await clickAction(cdp), 'error selection action could not be clicked');
    await waitForCard(cdp);
    await waitForStatus(cdp, 'error', 20000);
    await sleep(400);
    await shot(cdp, '15-transient-error.png');

    await goSettings(cdp);
    await clickNav(cdp, 'AI providers');
    await sleep(400);
    await shot(cdp, '16-settings-ai.png');
    await clickNav(cdp, 'General');
    await sleep(400);
    await shot(cdp, '17-settings-general.png');

    await leaveSettings(cdp);
    await goHome(cdp);
    await openSample(cdp, 'The Long Document');
    await cdp.waitFor(
      "document.querySelectorAll('[data-page-index]').length >= 3",
      30000,
      'long reader pages',
    );
    await sleep(1500);
    await shot(cdp, '18-reader-long.png');

    const exceptions = cdp.consoleLines.filter((line) => line.startsWith('[exception]'));
    if (exceptions.length > 0) {
      console.log('page exceptions:');
      for (const line of exceptions.slice(-10)) console.log('  ' + line);
    }
  } finally {
    cdp?.close();
    if (chrome) {
      chrome.kill();
      await sleep(400);
      try {
        process.kill(chrome.pid);
      } catch {
        // already gone
      }
    }
  }
  console.log('capture inventory written to ' + OUT_DIR);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
