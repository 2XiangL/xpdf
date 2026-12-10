// Shared Chrome DevTools Protocol plumbing for the real-engine tools.
//
// `selection-check.mjs` drives real selection gestures through it and
// `ui-capture.mjs` / `cdp-eval.mjs` reuse the same launch, connection, evaluate
// and input primitives, so every tool talks to Chrome the same way.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

/** Locate the Chrome/Edge binary the tools drive. */
export function findChrome() {
  const chrome =
    process.env.CHROME_PATH ??
    CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!chrome) throw new Error('no Chrome or Edge binary found (set CHROME_PATH)');
  return chrome;
}

/** Launch a headless Chrome with the DevTools protocol on `port`. */
export function launchChrome({
  port,
  userDataDir = resolve('.chrome-temp-cdp'),
  args = [],
}) {
  return spawn(
    findChrome(),
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
      ...args,
    ],
    { stdio: 'ignore', detached: false },
  );
}

const KEY_CODES = {
  Escape: 27,
  Enter: 13,
  Tab: 9,
  Backspace: 8,
  Delete: 46,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  ' ': 32,
};

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.consoleLines = [];
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.consoleAPICalled') {
        const text = (message.params.args ?? [])
          .map((arg) => arg.value ?? arg.description ?? '')
          .join(' ');
        this.consoleLines.push(`[${message.params.type}] ${text}`);
      }
      if (message.method === 'Runtime.exceptionThrown') {
        this.consoleLines.push(
          `[exception] ${message.params.exceptionDetails?.exception?.description ?? 'unknown'}`,
        );
      }
      for (const handler of this.handlers.get(message.method) ?? []) {
        handler(message.params);
      }
    });
  }

  /** Polls the DevTools endpoint until the page target is reachable. */
  static async connect(port, { timeoutMs = 25000, label = 'DevTools' } = {}) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = list.find((target) => target.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((resolvePromise, rejectPromise) => {
            ws.addEventListener('open', resolvePromise, { once: true });
            ws.addEventListener('error', rejectPromise, { once: true });
          });
          return new Cdp(ws);
        }
      } catch {
        // DevTools not ready yet.
      }
      await sleep(200);
    }
    throw new Error(`${label} did not become ready on port ${port}`);
  }

  send(method, params = {}) {
    return new Promise((resolvePromise, rejectPromise) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) {
    const existing = this.handlers.get(method) ?? [];
    existing.push(handler);
    this.handlers.set(method, existing);
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? 'evaluate failed',
      );
    }
    return result.result?.value;
  }

  async waitFor(expression, timeoutMs = 20000, label = expression) {
    const startedAt = Date.now();
    let lastError = null;
    while (Date.now() - startedAt < timeoutMs) {
      try {
        const value = await this.evaluate(expression);
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(150);
    }
    throw new Error(
      `Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`,
    );
  }

  async navigate(url) {
    const result = await this.send('Page.navigate', { url });
    // Page.navigate reports a load failure in the result, not as a protocol
    // error; a harness that waits afterwards must never silently keep driving
    // the previous document.
    if (result?.errorText) {
      throw new Error(`Navigation to ${url} failed: ${result.errorText}`);
    }
    return result;
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  }

  /** Captures the page as a PNG at `file`, creating its directory. */
  async screenshot(file) {
    mkdirSync(dirname(file), { recursive: true });
    const result = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(result.data, 'base64'));
    return file;
  }

  mouse(type, x, y, buttons = 0, button = 'left') {
    return this.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button,
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: 'mouse',
    });
  }

  move(x, y) {
    return this.mouse('mouseMoved', x, y, 1);
  }

  hover(x, y) {
    return this.mouse('mouseMoved', x, y, 0);
  }

  press(x, y) {
    return this.mouse('mousePressed', x, y, 1);
  }

  release(x, y) {
    return this.mouse('mouseReleased', x, y, 0);
  }

  /** Clicks at a point; pass `clickCount: 2` for the second click of a double-click. */
  async click(x, y, { clickCount = 1 } = {}) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount,
      pointerType: 'mouse',
    });
    await sleep(30);
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount,
      pointerType: 'mouse',
    });
  }

  /** Dispatches a wheel event; positive deltas scroll down/right. */
  async wheel(x, y, deltaY, deltaX = 0) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX,
      deltaY,
      button: 'none',
      buttons: 0,
      pointerType: 'mouse',
    });
  }

  async keyDown(key, { modifiers = 0, text, code, keyCode } = {}) {
    const virtualKeyCode = keyCode ?? KEY_CODES[key] ?? 0;
    await this.send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      key,
      code: code ?? key,
      windowsVirtualKeyCode: virtualKeyCode,
      nativeVirtualKeyCode: virtualKeyCode,
      modifiers,
      ...(text ? { text } : {}),
    });
  }

  async keyUp(key, { modifiers = 0, code, keyCode } = {}) {
    const virtualKeyCode = keyCode ?? KEY_CODES[key] ?? 0;
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code: code ?? key,
      windowsVirtualKeyCode: virtualKeyCode,
      nativeVirtualKeyCode: virtualKeyCode,
      modifiers,
    });
  }

  async pressKey(key, options = {}) {
    await this.keyDown(key, options);
    await sleep(20);
    await this.keyUp(key, options);
  }

  close() {
    this.ws.close();
  }
}

/**
 * Types into a React-controlled input the way a user would: set the native value
 * through the prototype setter, then dispatch the input event React listens to
 * (assigning `input.value` alone is ignored by the controlled input).
 */
export async function setInputValue(cdp, selector, value) {
  const applied = await cdp.evaluate(
    "(() => {" +
      "  const input = document.querySelector(" + JSON.stringify(selector) + ");" +
      "  if (!input) return false;" +
      "  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;" +
      "  setter.call(input, " + JSON.stringify(value) + ");" +
      "  input.dispatchEvent(new Event('input', { bubbles: true }));" +
      "  return true;" +
      "})()",
  );
  if (!applied) throw new Error('input not found: ' + selector);
}

/** Picks an option in a React-controlled <select> and fires React's change event. */
export async function setSelectValue(cdp, selector, value) {
  const applied = await cdp.evaluate(
    "(() => {" +
      "  const select = document.querySelector(" + JSON.stringify(selector) + ");" +
      "  if (!select) return false;" +
      "  select.value = " + JSON.stringify(value) + ";" +
      "  select.dispatchEvent(new Event('change', { bubbles: true }));" +
      "  return true;" +
      "})()",
  );
  if (!applied) throw new Error('select not found: ' + selector);
}

/**
 * Deterministic mock AI profile seeded into localStorage before the app loads.
 * The seed only runs when preferences are absent, so a scenario can change a
 * preference (for example the translation font size), reload the page and prove
 * the app hydrated the stored value instead of being re-seeded to defaults.
 */
export const MOCK_PROFILE_SCRIPT =
  'try {' +
  '  var profile = { id: "mock-profile", name: "Mock DeepSeek", presetId: "deepseek", protocol: "openai-chat", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", customInstructions: "", createdAt: 0, updatedAt: 0 };' +
  '  if (!localStorage.getItem("xpdf.preferences")) {' +
  '    localStorage.setItem("xpdf.preferences", JSON.stringify({ version: 1, data: { uiLanguage: "en", targetLanguage: "zh-CN", contextMode: "paragraph", activeProfileId: profile.id, profiles: [profile] } }));' +
  '  }' +
  '} catch (error) { console.warn("preferences seed failed", error); }';

/**
 * The one floating translation window's observable state: count, status, mode,
 * geometry, text, header labels and the body's scroll position. Used by every
 * harness that watches the window.
 */
export const WINDOW_STATE_SCRIPT = `(() => {
  const el = document.querySelector('[data-testid=translation-window]');
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  if (!el) return { count: 0, viewport };
  const body = el.querySelector('[data-testid=translation-body]');
  const header = el.querySelector('[data-testid=translation-window-header]');
  const rect = el.getBoundingClientRect();
  const bodyRect = body ? body.getBoundingClientRect() : null;
  return {
    count: document.querySelectorAll('[data-testid=translation-window]').length,
    status: el.dataset.windowStatus || null,
    mode: el.dataset.windowMode || null,
    translationId: el.dataset.translationId || null,
    text: body ? body.textContent.trim() : '',
    headerText: header ? header.textContent.replace(/[ ]+/g, ' ').trim() : '',
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
    viewport: viewport,
    body: body && bodyRect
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

export async function windowState(cdp) {
  return cdp.evaluate(WINDOW_STATE_SCRIPT);
}

/** The first sample page's text lines and page rect, in viewport coordinates. */
export const MEASURE_LINES_SCRIPT = `(() => {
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
  const pageRect = page.getBoundingClientRect();
  return {
    lines: lines,
    page: { left: pageRect.left, top: pageRect.top, right: pageRect.right, bottom: pageRect.bottom },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`;

export async function measureLines(cdp) {
  return cdp.evaluate(MEASURE_LINES_SCRIPT);
}

/**
 * Drags a selection across one visible line and waits for its Translate
 * action. Used by the harnesses that need a settled selection before acting.
 */
export async function selectLine(cdp, { excludeWindow = true } = {}) {
  const measured = await measureLines(cdp);
  if (!measured) return null;
  let excluded = null;
  if (excludeWindow) {
    const state = await windowState(cdp);
    if (state.count) excluded = state.rect;
  }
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

/** Resolves true once the element behind the CSS selector is gone. */
export async function waitForGone(cdp, selector, timeoutMs = 6000) {
  try {
    await cdp.waitFor(
      '!document.querySelector(' + JSON.stringify(selector) + ')',
      timeoutMs,
      selector + ' gone',
    );
    return true;
  } catch {
    return false;
  }
}

/** Rounds a measurement to one decimal for harness log lines. */
export function round(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Collects pass/fail rows for a check harness. `setPrefix` labels the current
 * document's scenarios; `countSkips` records skipped scenarios as passes.
 */
export function createRecorder({ countSkips = false } = {}) {
  const results = [];
  let prefix = '';
  const label = (name) => (prefix ? prefix + ': ' + name : name);
  function record(name, pass, detail) {
    const labelled = label(name);
    results.push({ name: labelled, pass: pass, detail: detail });
    console.log((pass ? 'PASS  ' : 'FAIL  ') + labelled + ' — ' + detail);
    return pass;
  }
  function skip(name, detail) {
    if (countSkips) {
      record(name, true, 'skipped: ' + detail);
      return;
    }
    console.log('SKIP  ' + label(name) + ' — ' + detail);
  }
  return {
    results: results,
    record: record,
    skip: skip,
    setPrefix(value) {
      prefix = value;
    },
  };
}
