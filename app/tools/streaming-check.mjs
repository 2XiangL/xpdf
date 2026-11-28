// Real-engine checks for live translation streaming and window auto-follow,
// driven through the Chrome DevTools Protocol.
//
// A dev server must already be running (Vite binds ::1 on this host, so the
// page is probed at http://localhost:5173/):
//   node node_modules/vite/bin/vite.js --port 5173
// then:
//   node tools/streaming-check.mjs       (or: pnpm check:streaming)
//
// The browser mock AI client streams token by token. The harness selects the
// dev "slow stream" demo state first so the whole status timeline and the
// auto-follow behaviour stay observable, then translates a selection and
// asserts:
//   stream-timeline   data-card-status goes requesting -> streaming -> complete
//   token-growth      text length grows across many polls while streaming and
//                     the streaming phase lasts far longer than one frame
//   auto-follow       while at the bottom, the newest text stays in view;
//                     scrolling up stops following, scrolling back resumes it
//
// Screenshots land in .screenshots/ for review (gitignored).
//
// Env: XPDF_URL (the page, default the dev server root), XPDF_CDP_PORT
//      (default 9417), XPDF_PROFILE, XPDF_SHOTS, XPDF_READY, CHROME_PATH.
//
// Exit code 0 when every scenario passes, 1 otherwise.
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Cdp, launchChrome } from './cdp-client.mjs';

const BASE_URL = (process.env.XPDF_URL ?? 'http://localhost:5173/').replace(/\?.*$/, '');
const SETTINGS_URL = BASE_URL + '?route=settings&tab=general';
const READY =
  process.env.XPDF_READY ??
  "document.querySelectorAll('[data-page-index] .textLayer span').length > 8";
const PORT = Number(process.env.XPDF_CDP_PORT ?? 9417);
const PROFILE_DIR = resolve(process.env.XPDF_PROFILE ?? '.chrome-temp-streaming-check');
const SHOTS = resolve(process.env.XPDF_SHOTS ?? '../.screenshots');
const VIEWPORT = { width: 1280, height: 900 };
const SAMPLE_TITLE = 'Reading with AI';
const FOLLOW_DISTANCE = 12;

const PROFILE_SCRIPT =
  'try {' +
  '  var profile = { id: "mock-profile", name: "Mock DeepSeek", presetId: "deepseek", protocol: "openai-chat", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", customInstructions: "", createdAt: 0, updatedAt: 0 };' +
  '  localStorage.setItem("xpdf.preferences", JSON.stringify({ version: 1, data: { uiLanguage: "en", targetLanguage: "zh-CN", contextMode: "paragraph", activeProfileId: profile.id, profiles: [profile] } }));' +
  '} catch (error) { console.warn("preferences seed failed", error); }';

const CARD_STATE = `(() => {
  const el = document.querySelector('[data-testid=translation-card]');
  if (!el) return { count: 0, at: Date.now() };
  const body = el.querySelector('[data-testid=translation-body]');
  const rect = el.getBoundingClientRect();
  const bodyRect = body ? body.getBoundingClientRect() : null;
  return {
    count: document.querySelectorAll('[data-testid=translation-card]').length,
    status: el.dataset.cardStatus || null,
    translationId: el.dataset.translationId || null,
    text: body ? body.textContent || '' : '',
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
    body: body
      ? {
          scrollTop: body.scrollTop,
          scrollHeight: body.scrollHeight,
          clientHeight: body.clientHeight,
          distance: body.scrollHeight - body.scrollTop - body.clientHeight,
          center: {
            x: Math.round(bodyRect.left + bodyRect.width / 2),
            y: Math.round(bodyRect.top + bodyRect.height / 2),
          },
        }
      : null,
    at: Date.now(),
  };
})()`;

const MEASURE_LINES = `(() => {
  const page = document.querySelector('[data-page-index]');
  if (!page) return null;
  const layer = page.querySelector('.textLayer');
  if (!layer) return null;
  const buckets = new Map();
  for (const span of layer.querySelectorAll('span')) {
    const rect = span.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    const key = Math.round(rect.top / 3);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ rect: rect, text: span.textContent || '' });
  }
  const lines = Array.from(buckets.values()).map((items) => ({
    left: Math.min.apply(null, items.map((item) => item.rect.left)),
    right: Math.max.apply(null, items.map((item) => item.rect.right)),
    top: Math.min.apply(null, items.map((item) => item.rect.top)),
    bottom: Math.max.apply(null, items.map((item) => item.rect.bottom)),
    text: items.map((item) => item.text).join('').replace(/[ ]+/g, ' ').trim(),
  })).sort((a, b) => a.top - b.top);
  return { lines: lines, viewport: { width: window.innerWidth, height: window.innerHeight } };
})()`;

const ACTION_POINT = `(() => {
  const el = document.querySelector('[data-testid=selection-action] button');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
})()`;

const results = [];

function record(name, pass, detail) {
  results.push({ name: name, pass: pass, detail: detail });
  console.log((pass ? 'PASS  ' : 'FAIL  ') + name + ' — ' + detail);
}

function round(value) {
  return Math.round(value * 10) / 10;
}

function describeCard(state) {
  if (!state || !state.count) return 'no window';
  return 'status ' + state.status + ', ' + state.text.trim().length + ' chars, body ' + round(state.body.distance) + 'px from bottom';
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
    `(() => {
      const el = document.querySelector('[data-testid=translation-card]');
      return Boolean(el) && el.dataset.cardStatus === ${JSON.stringify(status)};
    })()`,
    timeoutMs ?? 20000,
    'card status ' + status,
  );
  return cardState(cdp);
}

async function isStatus(cdp, status) {
  return cdp.evaluate(
    `(() => {
      const el = document.querySelector('[data-testid=translation-card]');
      return Boolean(el) && el.dataset.cardStatus === ${JSON.stringify(status)};
    })()`,
  );
}

async function selectSlowDemo(cdp) {
  const found = await cdp.waitFor(
    `(() => {
      const select = Array.from(document.querySelectorAll('select')).find((el) =>
        Array.from(el.options).some((option) => option.value === 'slow'));
      return Boolean(select);
    })()`,
    60000,
    'dev demo state control',
  );
  if (!found) return false;
  await cdp.evaluate(
    `(() => {
      const select = Array.from(document.querySelectorAll('select')).find((el) =>
        Array.from(el.options).some((option) => option.value === 'slow'));
      if (!select) return false;
      select.value = 'slow';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`,
  );
  // Re-enter Settings: a controlled select reads the demo store again, so the
  // value surviving the round trip proves React accepted the change.
  await cdp.evaluate("document.querySelector('header button')?.click()");
  await cdp.waitFor("Boolean(document.querySelector('header')) && !document.querySelector('select')", 10000, 'home view');
  await cdp.evaluate(
    `(() => {
      const button = Array.from(document.querySelectorAll('header button')).find((el) =>
        (el.textContent || '').trim().toLowerCase().includes('settings'));
      if (!button) return false;
      button.click();
      return true;
    })()`,
  );
  await cdp.waitFor(
    "Boolean(Array.from(document.querySelectorAll('select')).find((el) => Array.from(el.options).some((option) => option.value === 'slow')))",
    20000,
    'settings re-opened',
  );
  return cdp.evaluate(
    `(() => {
      const select = Array.from(document.querySelectorAll('select')).find((el) =>
        Array.from(el.options).some((option) => option.value === 'slow'));
      return select ? select.value : null;
    })()`,
  );
}

async function openSample(cdp) {
  await cdp.waitFor(
    `Boolean(Array.from(document.querySelectorAll('button')).find((el) => (el.textContent || '').includes(${JSON.stringify(SAMPLE_TITLE)})))`,
    20000,
    'home sample button',
  );
  await cdp.evaluate(
    `(() => {
      const button = Array.from(document.querySelectorAll('button')).find((el) =>
        (el.textContent || '').includes(${JSON.stringify(SAMPLE_TITLE)}));
      if (!button) return false;
      button.click();
      return true;
    })()`,
  );
  await cdp.waitFor(READY, 60000, 'reader text layer');
  await cdp.waitFor(
    "document.querySelector('[data-page-index] canvas')?.width > 0",
    30000,
    'reader canvas',
  );
  await sleep(1400);
}
async function selectLine(cdp) {
  const measured = await cdp.evaluate(MEASURE_LINES);
  if (!measured) return null;
  const lines = measured.lines.filter((line) => {
    if (line.text.length < 20) return false;
    if (line.top < 150) return false;
    if (line.bottom > measured.viewport.height - 40) return false;
    if (line.right - line.left < 140) return false;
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
    await cdp.move(Math.round(startX + ((endX - startX) * index) / steps), y);
    await sleep(25);
  }
  await cdp.release(endX, y);
  await sleep(180);
  try {
    await cdp.waitFor(
      "Boolean(document.querySelector('[data-testid=selection-action] button'))",
      6000,
      'selection action',
    );
  } catch {
    return null;
  }
  return line;
}

async function translate(cdp) {
  const line = await selectLine(cdp);
  if (!line) return { ok: false, reason: 'no selectable line or action' };
  const action = await cdp.evaluate(ACTION_POINT);
  if (!action) return { ok: false, reason: 'action vanished before clicking' };
  await cdp.click(action.x, action.y);
  const card = await waitForCard(cdp);
  return { ok: true, card: card };
}

async function startSampler(cdp, samples) {
  let running = true;
  const task = (async () => {
    while (running) {
      try {
        const state = await cardState(cdp);
        if (state.count) samples.push(state);
      } catch {
        // The page may be mid-navigation; skip this sample.
      }
      await sleep(35);
    }
  })();
  return () => {
    running = false;
    return task;
  };
}

async function dragResizeCorner(cdp, targetHeight, targetWidth) {
  const before = await cardState(cdp);
  if (!before.count) return null;
  const fromX = Math.round(before.rect.right - 5);
  const fromY = Math.round(before.rect.bottom - 5);
  const toX = Math.round(before.rect.left + targetWidth - 5);
  const toY = Math.round(before.rect.top + targetHeight - 5);
  await cdp.hover(fromX, fromY);
  await cdp.press(fromX, fromY);
  await sleep(60);
  const steps = 8;
  for (let index = 1; index <= steps; index += 1) {
    await cdp.move(
      Math.round(fromX + ((toX - fromX) * index) / steps),
      Math.round(fromY + ((toY - fromY) * index) / steps),
    );
    await sleep(20);
  }
  await cdp.release(toX, toY);
  await sleep(250);
  return cardState(cdp);
}

async function waitForOverflow(cdp, minOverflow, timeoutMs) {
  try {
    await cdp.waitFor(
      `(() => {
        const body = document.querySelector('[data-testid=translation-body]');
        return Boolean(body) && body.scrollHeight - body.clientHeight >= ${minOverflow};
      })()`,
      timeoutMs,
      'scrollable translation body',
    );
    return true;
  } catch {
    return false;
  }
}

function analyzeTimeline(samples) {
  const timeline = [];
  for (const sample of samples) {
    if (timeline.length === 0 || timeline[timeline.length - 1] !== sample.status) {
      timeline.push(sample.status);
    }
  }
  let growths = 0;
  let lastLength = 0;
  for (const sample of samples) {
    const length = sample.text.trim().length;
    if (sample.status === 'streaming' && length > lastLength) growths += 1;
    lastLength = length;
  }
  const first = (status) => {
    const index = timeline.indexOf(status);
    return index;
  };
  const requesting = first('requesting');
  const streaming = first('streaming');
  const complete = first('complete');
  const ordered =
    requesting >= 0 && streaming > requesting && complete > streaming;
  const streamingSample = samples.find((sample) => sample.status === 'streaming');
  const completeSample = samples.find((sample) => sample.status === 'complete');
  return {
    timeline: timeline,
    ordered: ordered,
    growths: growths,
    streamingMs:
      streamingSample && completeSample
        ? completeSample.at - streamingSample.at
        : 0,
    finalText: samples.length
      ? samples[samples.length - 1].text.trim()
      : '',
    finalStatus: samples.length ? samples[samples.length - 1].status : null,
    // The waiting state renders its label inside the body, so "no text yet"
    // means the body still shows only that short label.
    requestingLabelOnly:
      samples
        .filter((sample) => sample.status === 'requesting')
        .every((sample) => sample.text.trim().length <= 40),
  };
}
async function scenarioAutoFollow(cdp) {
  // Shrink to the minimum window size (280 x 140) so the body scrolls; the
  // mock translation is long enough to overflow by then.
  const shrunk = await dragResizeCorner(cdp, 140, 280);
  if (!shrunk || !shrunk.count) {
    record('auto-follow', false, 'could not shrink the window');
    return;
  }
  const overflowing = await waitForOverflow(cdp, 40, 8000);
  if (!overflowing) {
    const state = await cardState(cdp);
    record(
      'auto-follow',
      false,
      'translation body never overflowed after resizing: ' +
        'scrollHeight ' + (state.body ? state.body.scrollHeight : '?') +
        ', clientHeight ' + (state.body ? state.body.clientHeight : '?') +
        ', card ' + round(state.rect.width) + ' x ' + round(state.rect.height),
    );
    return;
  }
  if (!(await isStatus(cdp, 'streaming'))) {
    record('auto-follow', false, 'stream finished before auto-follow could be checked');
    return;
  }

  // At the bottom: every new token keeps the newest text in view.
  const followStart = await cardState(cdp);
  await sleep(700);
  const followLater = await cardState(cdp);
  const followed =
    followLater.text.trim().length > followStart.text.trim().length &&
    followLater.body.distance <= FOLLOW_DISTANCE;
  record(
    'auto-follow-keeps-newest-text-visible',
    followed,
    'text ' + followStart.text.trim().length + ' -> ' + followLater.text.trim().length + ' chars, body ' + round(followLater.body.distance) + 'px from bottom',
  );

  // Scrolling up stops following: later tokens must not yank the text back.
  await cdp.wheel(followLater.body.center.x, followLater.body.center.y, -260);
  await sleep(300);
  const scrolled = await cardState(cdp);
  const atBottomAfterWheel = scrolled.body.distance <= FOLLOW_DISTANCE;
  const textWhenScrolled = scrolled.text.trim().length;
  await sleep(700);
  const afterScroll = await cardState(cdp);
  const stayed =
    afterScroll.text.trim().length > textWhenScrolled &&
    afterScroll.body.distance > FOLLOW_DISTANCE &&
    Math.abs(afterScroll.body.scrollTop - scrolled.body.scrollTop) <= 4;
  record(
    'auto-follow-stops-on-scroll-up',
    !atBottomAfterWheel && stayed,
    'after wheel up body is ' + round(scrolled.body.distance) + 'px from bottom; text ' + textWhenScrolled + ' -> ' + afterScroll.text.trim().length + ' chars; scrollTop ' + round(scrolled.body.scrollTop) + ' -> ' + round(afterScroll.body.scrollTop),
  );

  // Scrolling back to the bottom resumes following.
  await cdp.wheel(afterScroll.body.center.x, afterScroll.body.center.y, 3000);
  await sleep(350);
  const bottom = await cardState(cdp);
  const textAtBottom = bottom.text.trim().length;
  await sleep(700);
  const resumed = await cardState(cdp);
  const followsAgain =
    bottom.body.distance <= FOLLOW_DISTANCE &&
    resumed.text.trim().length > textAtBottom &&
    resumed.body.distance <= FOLLOW_DISTANCE;
  record(
    'auto-follow-resumes-at-bottom',
    followsAgain,
    'back at bottom (' + round(bottom.body.distance) + 'px); text ' + textAtBottom + ' -> ' + resumed.text.trim().length + ' chars; body ' + round(resumed.body.distance) + 'px from bottom',
  );
}

async function main() {
  // Fail fast with a clear message when the dev server is not up.
  try {
    const probe = await fetch(BASE_URL + '__xpdf_probe__');
    void probe;
  } catch (error) {
    console.error('dev server not reachable at ' + BASE_URL + ': ' + error.message);
    console.error('start it with: node node_modules/vite/bin/vite.js --port 5173');
    process.exitCode = 2;
    return;
  }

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

    await cdp.navigate(SETTINGS_URL);
    const demoState = await selectSlowDemo(cdp);
    record(
      'demo-slow-seeded',
      demoState === 'slow',
      'dev demo state after re-entering settings: ' + JSON.stringify(demoState),
    );
    if (demoState !== 'slow') {
      record('stream-timeline', false, 'slow demo state was not accepted');
      record('token-growth', false, 'slow demo state was not accepted');
      record('auto-follow', false, 'slow demo state was not accepted');
      return;
    }

    await cdp.evaluate("document.querySelector('header button')?.click()");
    await openSample(cdp);

    const started = await translate(cdp);
    if (!started.ok) {
      record('stream-timeline', false, started.reason);
      record('token-growth', false, started.reason);
      record('auto-follow', false, started.reason);
      return;
    }

    const samples = [];
    const stopSampling = await startSampler(cdp, samples);
    let autoFollowError = null;
    try {
      await waitForStatus(cdp, 'streaming', 20000);
      await scenarioAutoFollow(cdp);
      await waitForStatus(cdp, 'complete', 90000);
      await sleep(250);
    } catch (error) {
      autoFollowError = error.message;
    } finally {
      await sleep(100);
      await stopSampling();
    }

    const analysis = analyzeTimeline(samples);
    record(
      'stream-timeline',
      analysis.ordered && analysis.requestingLabelOnly,
      'status timeline ' + analysis.timeline.join(' -> ') + ', requesting showed the waiting label only ' + analysis.requestingLabelOnly,
    );
    record(
      'token-growth',
      analysis.growths >= 8 && analysis.streamingMs >= 2000,
      analysis.growths + ' growing polls while streaming over ' + Math.round(analysis.streamingMs) + ' ms',
    );
    record(
      'stream-completes',
      analysis.finalStatus === 'complete' && analysis.finalText.length > 0,
      'final status ' + analysis.finalStatus + ', ' + analysis.finalText.length + ' chars' + (autoFollowError ? ' (' + autoFollowError + ')' : ''),
    );
    const final = await cardState(cdp);
    if (final.count) {
      await cdp.screenshot(SHOTS + '/streaming-final.png');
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
