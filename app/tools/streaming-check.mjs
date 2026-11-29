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
//   stream-timeline   data-window-status goes requesting -> streaming -> complete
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
import {
  Cdp,
  MOCK_PROFILE_SCRIPT,
  createRecorder,
  launchChrome,
  round,
  selectLine,
  windowState,
} from './cdp-client.mjs';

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

const ACTION_POINT = `(() => {
  const el = document.querySelector('[data-testid=selection-action] button');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
})()`;

const recorder = createRecorder();

async function waitForWindow(cdp, timeoutMs) {
  await cdp.waitFor(
    "Boolean(document.querySelector('[data-testid=translation-window]'))",
    timeoutMs ?? 15000,
    'translation window',
  );
  return windowState(cdp);
}

async function waitForStatus(cdp, status, timeoutMs) {
  await cdp.waitFor(
    `(() => {
      const el = document.querySelector('[data-testid=translation-window]');
      return Boolean(el) && el.dataset.windowStatus === ${JSON.stringify(status)};
    })()`,
    timeoutMs ?? 20000,
    'window status ' + status,
  );
  return windowState(cdp);
}

async function isStatus(cdp, status) {
  return cdp.evaluate(
    `(() => {
      const el = document.querySelector('[data-testid=translation-window]');
      return Boolean(el) && el.dataset.windowStatus === ${JSON.stringify(status)};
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
async function translate(cdp) {
  const line = await selectLine(cdp);
  if (!line) return { ok: false, reason: 'no selectable line or action' };
  const action = await cdp.evaluate(ACTION_POINT);
  if (!action) return { ok: false, reason: 'action vanished before clicking' };
  await cdp.click(action.x, action.y);
  const win = await waitForWindow(cdp);
  return { ok: true, window: win };
}

async function startSampler(cdp, samples) {
  let running = true;
  const task = (async () => {
    while (running) {
      try {
        const state = await windowState(cdp);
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
  const before = await windowState(cdp);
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
  return windowState(cdp);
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
    recorder.record('auto-follow', false, 'could not shrink the window');
    return;
  }
  const overflowing = await waitForOverflow(cdp, 40, 8000);
  if (!overflowing) {
    const state = await windowState(cdp);
    recorder.record(
      'auto-follow',
      false,
      'translation body never overflowed after resizing: ' +
        'scrollHeight ' + (state.body ? state.body.scrollHeight : '?') +
        ', clientHeight ' + (state.body ? state.body.clientHeight : '?') +
        ', win ' + round(state.rect.width) + ' x ' + round(state.rect.height),
    );
    return;
  }
  if (!(await isStatus(cdp, 'streaming'))) {
    recorder.record('auto-follow', false, 'stream finished before auto-follow could be checked');
    return;
  }

  // At the bottom: every new token keeps the newest text in view.
  const followStart = await windowState(cdp);
  await sleep(700);
  const followLater = await windowState(cdp);
  const followed =
    followLater.text.trim().length > followStart.text.trim().length &&
    followLater.body.distance <= FOLLOW_DISTANCE;
  recorder.record(
    'auto-follow-keeps-newest-text-visible',
    followed,
    'text ' + followStart.text.trim().length + ' -> ' + followLater.text.trim().length + ' chars, body ' + round(followLater.body.distance) + 'px from bottom',
  );

  // Scrolling up stops following: later tokens must not yank the text back.
  await cdp.wheel(followLater.body.center.x, followLater.body.center.y, -260);
  await sleep(300);
  const scrolled = await windowState(cdp);
  const atBottomAfterWheel = scrolled.body.distance <= FOLLOW_DISTANCE;
  const textWhenScrolled = scrolled.text.trim().length;
  await sleep(700);
  const afterScroll = await windowState(cdp);
  const stayed =
    afterScroll.text.trim().length > textWhenScrolled &&
    afterScroll.body.distance > FOLLOW_DISTANCE &&
    Math.abs(afterScroll.body.scrollTop - scrolled.body.scrollTop) <= 4;
  recorder.record(
    'auto-follow-stops-on-scroll-up',
    !atBottomAfterWheel && stayed,
    'after wheel up body is ' + round(scrolled.body.distance) + 'px from bottom; text ' + textWhenScrolled + ' -> ' + afterScroll.text.trim().length + ' chars; scrollTop ' + round(scrolled.body.scrollTop) + ' -> ' + round(afterScroll.body.scrollTop),
  );

  // Scrolling back to the bottom resumes following.
  await cdp.wheel(afterScroll.body.center.x, afterScroll.body.center.y, 3000);
  await sleep(350);
  const bottom = await windowState(cdp);
  const textAtBottom = bottom.text.trim().length;
  await sleep(700);
  const resumed = await windowState(cdp);
  const followsAgain =
    bottom.body.distance <= FOLLOW_DISTANCE &&
    resumed.text.trim().length > textAtBottom &&
    resumed.body.distance <= FOLLOW_DISTANCE;
  recorder.record(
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
      source: MOCK_PROFILE_SCRIPT,
    });
    await cdp.setViewport(VIEWPORT.width, VIEWPORT.height);

    await cdp.navigate(SETTINGS_URL);
    const demoState = await selectSlowDemo(cdp);
    recorder.record(
      'demo-slow-seeded',
      demoState === 'slow',
      'dev demo state after re-entering settings: ' + JSON.stringify(demoState),
    );
    if (demoState !== 'slow') {
      recorder.record('stream-timeline', false, 'slow demo state was not accepted');
      recorder.record('token-growth', false, 'slow demo state was not accepted');
      recorder.record('auto-follow', false, 'slow demo state was not accepted');
      return;
    }

    await cdp.evaluate("document.querySelector('header button')?.click()");
    await openSample(cdp);

    const started = await translate(cdp);
    if (!started.ok) {
      recorder.record('stream-timeline', false, started.reason);
      recorder.record('token-growth', false, started.reason);
      recorder.record('auto-follow', false, started.reason);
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
    recorder.record(
      'stream-timeline',
      analysis.ordered && analysis.requestingLabelOnly,
      'status timeline ' + analysis.timeline.join(' -> ') + ', requesting showed the waiting label only ' + analysis.requestingLabelOnly,
    );
    recorder.record(
      'token-growth',
      analysis.growths >= 8 && analysis.streamingMs >= 2000,
      analysis.growths + ' growing polls while streaming over ' + Math.round(analysis.streamingMs) + ' ms',
    );
    recorder.record(
      'stream-completes',
      analysis.finalStatus === 'complete' && analysis.finalText.length > 0,
      'final status ' + analysis.finalStatus + ', ' + analysis.finalText.length + ' chars' + (autoFollowError ? ' (' + autoFollowError + ')' : ''),
    );
    const final = await windowState(cdp);
    if (final.count) {
      await cdp.screenshot(SHOTS + '/streaming-final.png');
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
