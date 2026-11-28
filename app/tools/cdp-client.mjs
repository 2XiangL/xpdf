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
    await this.send('Page.navigate', { url });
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